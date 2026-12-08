// Plain-text report for the terminal.
import { CATEGORY_LABELS } from './lexicon.js';

const TIER_LABEL = { must: 'MUST HAVE', should: 'IMPORTANT', nice: 'NICE TO HAVE' };

export function formatReport(r, { color = false } = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const red = (s) => c('31', s), green = (s) => c('32', s), yellow = (s) => c('33', s), bold = (s) => c('1', s), dim = (s) => c('2', s);
  const out = [];
  const cov = r.coverage;
  out.push(bold(`Match score: ${r.score}%`) + dim('  (share of the job\'s weighted asks your resume covers)'));
  out.push(`Must-haves ${cov.must.matched}/${cov.must.total} · Important ${cov.should.matched}/${cov.should.total} · Nice-to-haves ${cov.nice.matched}/${cov.nice.total}`);
  for (const w of r.warnings) out.push(yellow('! ' + w));
  out.push('');

  out.push(bold(`MISSING (${r.missing.length})`) + dim(' — ranked by how much the job asks for them'));
  if (!r.missing.length) out.push(green('  Nothing missing from the skills this checker knows about.'));
  for (const tier of ['must', 'should', 'nice']) {
    const list = r.missing.filter((m) => m.tier === tier);
    if (!list.length) continue;
    out.push(`  ${tier === 'must' ? red(TIER_LABEL[tier]) : TIER_LABEL[tier]}`);
    for (const m of list) {
      const yrs = m.years ? `, ${m.years}+ yrs` : '';
      out.push(`  ${red('✗')} ${m.jdTerm}${dim(` [${CATEGORY_LABELS[m.category] ?? m.category}${yrs}, weight ${m.importance}]`)}`);
      out.push(dim(`      "${m.why}"`));
    }
  }
  out.push('');

  out.push(bold(`MATCHED (${r.matched.length})`));
  for (const m of r.matched) {
    const notes = [];
    if (m.coveredBy) notes.push(dim(`covered: the job accepts ${m.coveredBy} instead`));
    if (m.phrasing) notes.push(yellow(`write "${m.phrasing.jd}" (you wrote "${m.phrasing.resume.join('", "')}")`));
    if (m.listedOnly) notes.push(yellow('only listed, not shown in experience/projects'));
    out.push(`  ${green('✓')} ${m.name}${dim(` [${TIER_LABEL[m.tier].toLowerCase()}]`)}${notes.length ? '  ' + notes.join('; ') : ''}`);
  }

  if (r.keywords.length) {
    out.push('');
    out.push(bold('OTHER RECURRING TERMS IN THE JOB POST') + dim(' — domain words worth echoing if true'));
    for (const k of r.keywords) out.push(`  ${k.inResume ? green('✓') : red('✗')} ${k.term} ${dim(`×${k.count}`)}`);
  }
  return out.join('\n');
}
