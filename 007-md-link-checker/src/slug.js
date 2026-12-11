// Heading → anchor ids, the way GitHub renders them (also matches most static site generators
// that use github-slugger: Docusaurus, VitePress, Astro, MkDocs with the "github" toc slugify).

/** Strip Markdown inline syntax so we slug the text a reader sees, not the source. */
export function headingText(raw) {
  let s = raw;
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '');            // images render as <img>, no text
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');            // [text](url) -> text
  s = s.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');           // [text][ref] -> text
  s = s.replace(/<[^>]+>/g, '');                            // inline HTML tags
  // Emphasis markers are removed, but not inside `code` (where __init__ stays __init__).
  const parts = s.split(/(`+[^`]*`+)/);
  return parts.map((p, i) => {
    if (i % 2 === 1) return p.replace(/^`+|`+$/g, '');
    return p
      .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
      .replace(/\*+/g, '')
      .replace(/~~/g, '')
      .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '');
  }).join('').trim();
}

/** GitHub's slug: lower-case, drop punctuation (keep letters, digits, `_`, `-`), spaces → `-`. */
export function githubSlug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');
}

/** Hands out unique slugs exactly like github-slugger: a second "Usage" becomes `usage-1`, a third `usage-2`. */
export class Slugger {
  constructor() { this.occurrences = new Map(); }
  slug(text) {
    const original = githubSlug(text);
    let id = original;
    while (this.occurrences.has(id)) {
      const n = this.occurrences.get(original) + 1;
      this.occurrences.set(original, n);
      id = `${original}-${n}`;
    }
    this.occurrences.set(id, 0);
    return id;
  }
}
