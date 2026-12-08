// Find lexicon skills in segmented text, longest match first so that
// "React Native" is not also counted as "React", or "SQL Server" as "SQL".
import { LEXICON } from './lexicon.js';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BEFORE = "(?<![A-Za-z0-9+#.&'’/-])";
const BEFORE_LOOSE = "(?<![A-Za-z0-9+#&'’])"; // allows "Node.js/React", "AWS/GCP"
const AFTER = "(?![A-Za-z0-9+#&])";
const AFTER_STRICT = "(?![A-Za-z0-9+#&'’]|-[A-Za-z0-9])"; // short case-sensitive words: "Go-to-market" is not Go

export function compileAlias(alias) {
  if (alias instanceof RegExp) return new RegExp(alias.source, 'g');
  let caseSensitive = false;
  let a = alias;
  if (a.startsWith('=')) { caseSensitive = true; a = a.slice(1); }
  const body = a.split(/\s+/).map((part) => escape(part).replace(/-/g, '[\\s-]?')).join('[\\s-]+');
  const before = a.startsWith('.') ? BEFORE.replace('.', '') : BEFORE_LOOSE;
  return new RegExp(before + body + (caseSensitive ? AFTER_STRICT : AFTER), caseSensitive ? 'g' : 'gi');
}

/** Compile the lexicon once: [{ name, category, patterns: RegExp[] }] */
export function compileLexicon(lexicon = LEXICON) {
  return lexicon.map(([name, category, aliases]) => {
    const all = [...aliases];
    const covered = aliases.some((a) => typeof a === 'string' && a.replace(/^=/, '').toLowerCase() === name.toLowerCase());
    if (!covered && name.length > 2) all.unshift(name);
    return { name, category, patterns: all.map(compileAlias) };
  });
}

let DEFAULT;
export function defaultSkills() { return (DEFAULT ??= compileLexicon()); }

/**
 * Find skill mentions in one sentence.
 * @returns {{name:string, category:string, surface:string, start:number, end:number}[]}
 */
export function findInSentence(text, skills = defaultSkills()) {
  const cands = [];
  for (const sk of skills) {
    for (const re of sk.patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        if (!m[0]) { re.lastIndex++; continue; }
        cands.push({ name: sk.name, category: sk.category, surface: m[0], start: m.index, end: m.index + m[0].length });
      }
    }
  }
  // Longest first; drop anything overlapping an already-claimed span.
  cands.sort((x, y) => (y.end - y.start) - (x.end - x.start) || x.start - y.start);
  const claimed = [];
  for (const c of cands) {
    if (claimed.some((k) => c.start < k.end && k.start < c.end)) continue;
    claimed.push(c);
  }
  return claimed.sort((x, y) => x.start - y.start);
}

/** Normalise a surface form for "did you use the same wording?" comparisons. */
export function normSurface(s) {
  return s.toLowerCase().replace(/[\s-]+/g, ' ').trim();
}
