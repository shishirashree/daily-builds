// Small helpers shared by the checker, the CLI and the browser page.

/** Edit distance between two strings (insert / delete / substitute = 1). */
export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

/** The candidate closest to `target`, or null if none is close enough to be a plausible typo. */
export function closest(target, candidates) {
  let best = null;
  let bestD = Infinity;
  const t = target.toLowerCase();
  for (const c of candidates) {
    const d = levenshtein(t, c.toLowerCase());
    if (d < bestD) { best = c; bestD = d; }
  }
  const limit = Math.max(2, Math.floor(target.length / 4));
  return best !== null && bestD <= limit ? best : null;
}

/** Normalise a POSIX-style relative path: collapse `.`, `..` and duplicate slashes. Leading `..` are kept. */
export function normalizePath(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else out.push('..');
    } else out.push(part);
  }
  return out.join('/');
}

export function dirname(p) {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}

export function basename(p) {
  return p.slice(p.lastIndexOf('/') + 1);
}

export function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i).toLowerCase();
}

export function joinPath(...parts) {
  return normalizePath(parts.filter(Boolean).join('/'));
}

/**
 * Turn a simple glob into a RegExp matched against a relative POSIX path.
 * Supports `**` (any number of folders), `*` (anything but `/`) and `?`.
 * A pattern without a slash matches a file or folder name at any depth (like .gitignore).
 */
export function globToRegExp(glob) {
  let g = glob.replace(/\\/g, '/').replace(/\/+$/, '');
  const anchored = g.includes('/');
  if (g.startsWith('/')) g = g.slice(1);
  if (g.startsWith('./')) g = g.slice(2);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(anchored ? `^${re}(?:/.*)?$` : `(?:^|/)${re}(?:/.*)?$`);
}

export const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdx', '.mdown', '.mkd']);
export const isMarkdown = (p) => MARKDOWN_EXTS.has(extname(p));
export const isHtml = (p) => ['.html', '.htm'].includes(extname(p));
