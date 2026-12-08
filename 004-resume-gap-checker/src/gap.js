// The analysis: what does the job ask for, how much does each thing matter,
// and what does the resume cover, miss, or say in different words?
import { segment, cueOf, yearsIn, SECTION_WEIGHTS, words, isStopword, stem } from './text.js';
import { findInSentence, defaultSkills, normSurface } from './match.js';

const SOFT_FACTOR = 0.4;      // soft skills are in every JD; they rarely decide an ATS ranking
const MIN_IMPORTANCE = 0.5;   // below this a skill was only name-dropped in "About us"
const MAX_MENTION = 4.5;      // one sentence can't make a skill matter more than this

/**
 * Collect every skill a JD asks for, scored by where and how it is asked for.
 * @returns {Map<string, object>} name → requirement
 */
export function extractRequirements(jdText, skills = defaultSkills()) {
  const reqs = new Map();
  for (const s of segment(jdText, 'jd')) {
    const found = findInSentence(s.text, skills);
    if (!found.length) continue;
    const { mult, cue } = cueOf(s.text);
    const yrs = yearsIn(s.text);
    // "3+ years of Python" belongs to the first skill after the number (or the last one before it)
    const yearsOwner = yrs && (found.find((f) => f.start > yrs.index) ?? found[found.length - 1]).name;
    const groups = alternativeGroups(s.text, found);
    for (const f of found) {
      let r = reqs.get(f.name);
      if (!r) {
        r = { name: f.name, category: f.category, importance: 0, mentions: [], surfaces: new Map(), years: null, alternatives: new Set() };
        reqs.set(f.name, r);
      }
      const w = Math.min(MAX_MENTION, SECTION_WEIGHTS[s.section] * mult) * (f.category === 'soft' ? SOFT_FACTOR : 1);
      r.importance += w;
      r.mentions.push({ text: s.text, section: s.section, cue, line: s.line, weight: w });
      const key = normSurface(f.surface);
      r.surfaces.set(key, { form: f.surface, count: (r.surfaces.get(key)?.count ?? 0) + 1 });
      if (yearsOwner === f.name) r.years = Math.max(r.years ?? 0, yrs.years);
      for (const g of groups) if (g.includes(f.name)) g.forEach((n) => n !== f.name && r.alternatives.add(n));
    }
  }
  for (const [name, r] of reqs) {
    if (r.importance < MIN_IMPORTANCE) { reqs.delete(name); continue; }
    r.tier = tierOf(r);
    r.importance = Math.round(r.importance * 100) / 100;
  }
  return reqs;
}

/**
 * Skills offered as alternatives in one sentence: "Django or FastAPI", "AWS/GCP/Azure",
 * "React, Vue or Angular". Returns arrays of skill names.
 */
export function alternativeGroups(text, found) {
  const groups = [];
  let run = [found[0]], hasOr = false;
  const flush = () => { if (hasOr && run.length > 1) groups.push([...new Set(run.map((f) => f.name))]); };
  for (let i = 1; i < found.length; i++) {
    const between = text.slice(found[i - 1].end, found[i].start);
    if (/^\s*(,\s*)?(or|\/|and\/or)\s*$/i.test(between)) { hasOr = true; run.push(found[i]); }
    else if (/^\s*,\s*$/.test(between)) run.push(found[i]);
    else { flush(); run = [found[i]]; hasOr = false; }
  }
  if (found.length) flush();
  return groups;
}

function tierOf(r) {
  const counted = r.mentions.filter((m) => m.section !== 'about' && m.section !== 'benefits');
  if (counted.length && counted.every((m) => m.section === 'preferred' || m.cue === 'preferred')) return 'nice';
  if (r.category === 'soft') return r.importance >= 3 ? 'should' : 'nice';
  const mustMention = counted.some((m) => m.cue !== 'preferred' && (m.section === 'required' || m.section === 'title' || m.cue === 'strong'));
  if (mustMention || r.importance >= 6) return 'must';
  return 'should';
}

/**
 * Index a resume: for every skill, where it appears and how it was written.
 * @returns {{skills: Map<string, {sections:Set<string>, surfaces:Set<string>, lines:number[]}>, sections:Set<string>, sentences:object[]}}
 */
export function indexResume(resumeText, skills = defaultSkills()) {
  const sentences = segment(resumeText, 'resume');
  const found = new Map();
  const sections = new Set();
  for (const s of sentences) {
    sections.add(s.section);
    for (const f of findInSentence(s.text, skills)) {
      let e = found.get(f.name);
      if (!e) found.set(f.name, (e = { sections: new Set(), surfaces: new Set(), lines: [] }));
      e.sections.add(s.section);
      e.surfaces.add(normSurface(f.surface));
      if (!e.lines.includes(s.line)) e.lines.push(s.line);
    }
  }
  return { skills: found, sections, sentences };
}

const TIER_ORDER = { must: 0, should: 1, nice: 2 };

/**
 * Compare a resume against a job description.
 */
export function analyze(jdText, resumeText, opts = {}) {
  const skills = opts.skills ?? defaultSkills();
  if (!String(jdText ?? '').trim()) throw new Error('The job description is empty. Paste the full job post, including its requirements.');
  if (!String(resumeText ?? '').trim()) throw new Error('The resume is empty. Paste your resume text (or upload a .txt/.pdf).');

  const reqs = [...extractRequirements(jdText, skills).values()];
  const resume = indexResume(resumeText, skills);
  const hasEvidenceSections = resume.sections.has('experience') || resume.sections.has('projects');

  const matched = [];
  const missing = [];
  for (const r of reqs) {
    const jdForms = [...r.surfaces.values()].sort((a, b) => b.count - a.count);
    const item = {
      name: r.name, category: r.category, tier: r.tier, importance: r.importance, years: r.years,
      jdTerm: jdForms[0].form, why: bestQuote(r.mentions),
    };
    const hit = resume.skills.get(r.name);
    if (!hit) {
      // "Django or FastAPI": having Django covers this ask.
      const alt = [...r.alternatives].find((n) => resume.skills.has(n));
      if (alt) { item.coveredBy = alt; matched.push(item); } else missing.push(item);
      continue;
    }
    item.resumeSections = [...hit.sections];
    item.resumeLines = hit.lines;
    // ATS keyword filters are often literal: "k8s" doesn't satisfy a search for "Kubernetes".
    if (!jdForms.some((f) => hit.surfaces.has(normSurface(f.form)))) {
      item.phrasing = { jd: jdForms[0].form, resume: [...hit.surfaces] };
    }
    // Listed in a skills block but never shown in experience/projects.
    if (hasEvidenceSections && r.category !== 'soft' &&
        [...hit.sections].every((s) => s === 'skills' || s === 'summary' || s === 'header' || s === 'other')) {
      item.listedOnly = true;
    }
    matched.push(item);
  }
  const byRank = (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.importance - a.importance || a.name.localeCompare(b.name);
  matched.sort(byRank);
  missing.sort(byRank);

  const total = reqs.reduce((s, r) => s + r.importance, 0);
  const got = matched.reduce((s, r) => s + r.importance, 0);
  const tierCount = (list, t) => list.filter((x) => x.tier === t).length;
  const keywords = otherKeywords(jdText, resumeText, skills, opts.maxKeywords ?? 12);

  return {
    score: total ? Math.round((got / total) * 100) : 0,
    coverage: Object.fromEntries(['must', 'should', 'nice'].map((t) => [t, {
      matched: tierCount(matched, t), total: tierCount(matched, t) + tierCount(missing, t),
    }])),
    matched,
    missing,
    phrasing: matched.filter((m) => m.phrasing),
    listedOnly: matched.filter((m) => m.listedOnly),
    keywords,
    resumeSections: [...resume.sections],
    warnings: buildWarnings(reqs, resume, hasEvidenceSections),
  };
}

function bestQuote(mentions) {
  const rank = (m) => (m.section === 'title' ? 5 : 0) + m.weight + (m.cue === 'strong' ? 1 : 0);
  const best = [...mentions].sort((a, b) => rank(b) - rank(a))[0];
  const t = best.text;
  return t.length > 160 ? t.slice(0, 157).trimEnd() + '…' : t;
}

function buildWarnings(reqs, resume, hasEvidence) {
  const w = [];
  if (!reqs.length) w.push('No known skills were found in the job description. Check it is the full post, or look at the "Other recurring terms" list.');
  if (reqs.length && !reqs.some((r) => ['must', 'should'].includes(r.tier) && r.category !== 'soft')) {
    w.push('The job description has no clearly required technical skills, so the score leans on soft skills and nice-to-haves.');
  }
  if (!hasEvidence) w.push('No "Experience" or "Projects" heading was found in the resume. ATS parsers rely on standard headings; add them so your work is read as experience.');
  if (resume.sentences.length < 5) w.push('The resume text is very short. If you pasted from a PDF, check the whole document came through.');
  return w;
}

/**
 * Words and two-word phrases the JD repeats that aren't in the skill lexicon
 * (domain terms like "payments", "reconciliation", "underwriting"), and whether the resume has them.
 */
export function otherKeywords(jdText, resumeText, skills = defaultSkills(), limit = 12) {
  const counts = new Map();
  for (const s of segment(jdText, 'jd')) {
    const weight = SECTION_WEIGHTS[s.section];
    if (weight < 1) continue;
    const spans = findInSentence(s.text, skills);
    const toks = words(s.text).filter((t) => !spans.some((sp) => t.start < sp.end && sp.start < t.end));
    const ok = (t) => t.w.length > 2 && !isStopword(t.w) && !/\d/.test(t.w);
    const bump = (key, display, isBigram) => {
      const e = counts.get(key) ?? { display, n: 0, score: 0, isBigram };
      e.n += 1; e.score += weight;
      counts.set(key, e);
    };
    const seen = new Set();
    toks.forEach((t, i) => {
      if (!ok(t)) return;
      const k1 = stem(t.w);
      if (!seen.has(k1)) { seen.add(k1); bump(k1, t.w.toLowerCase(), false); }
      const nx = toks[i + 1];
      if (nx && ok(nx) && /^[\s-]+$/.test(s.text.slice(t.end, nx.start))) {
        const k2 = k1 + ' ' + stem(nx.w);
        if (!seen.has(k2)) { seen.add(k2); bump(k2, (t.w + ' ' + nx.w).toLowerCase(), true); }
      }
    });
  }
  let terms = [...counts.entries()].filter(([, e]) => e.n >= 2);
  // A phrase that is repeated makes its single words redundant if they never appear on their own.
  const bigrams = terms.filter(([, e]) => e.isBigram);
  terms = terms.filter(([k, e]) => e.isBigram || !bigrams.some(([bk, be]) => be.n >= e.n && bk.split(' ').includes(k)));
  terms.sort((a, b) => b[1].score - a[1].score || b[1].n - a[1].n || a[0].localeCompare(b[0]));

  const resumeStems = words(String(resumeText ?? '')).map((t) => stem(t.w));
  const resumeSet = new Set(resumeStems);
  const resumeBigrams = new Set(resumeStems.slice(1).map((s, i) => resumeStems[i] + ' ' + s));
  return terms.slice(0, limit).map(([k, e]) => ({
    term: e.display,
    count: e.n,
    inResume: e.isBigram ? resumeBigrams.has(k) : resumeSet.has(k),
  }));
}
