// The checker's file-system interface backed by the real disk (Node only).

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { globToRegExp, isMarkdown } from './util.js';

const ALWAYS_SKIP = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__', '.next', '.cache']);
const toPosix = (p) => p.split(sep).join('/');

export function createNodeFs(rootDir) {
  const root = resolve(rootDir);
  const abs = (p) => resolve(root, p);
  let all = null;
  return {
    root,
    stat(p) {
      try {
        const s = statSync(abs(p));
        return s.isDirectory() ? 'dir' : 'file';
      } catch { return null; }
    },
    readText(p) {
      try { return readFileSync(abs(p), 'utf8'); } catch { return null; }
    },
    list(dir) {
      try { return readdirSync(abs(dir)); } catch { return []; }
    },
    allFiles() {
      if (!all) all = walk(root, '', []).files;
      return all;
    },
    canSee: () => true,
  };
}

function walk(root, rel, excludes, out = { files: [] }) {
  let entries;
  try { entries = readdirSync(resolve(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (excludes.some((re) => re.test(p))) continue;
    if (e.isDirectory()) {
      if (!ALWAYS_SKIP.has(e.name)) walk(root, p, excludes, out);
    } else out.files.push(p);
  }
  return out;
}

/**
 * Expand CLI arguments (files and folders, relative to cwd) into Markdown paths relative to `root`.
 * Throws with a readable message if an argument does not exist.
 */
export function findMarkdownFiles(root, args, excludeGlobs = []) {
  const excludes = excludeGlobs.map(globToRegExp);
  const rootAbs = resolve(root);
  const found = new Set();
  for (const arg of args.length ? args : ['.']) {
    const a = resolve(arg);
    let st;
    try { st = statSync(a); } catch { throw new Error(`no such file or folder: ${arg}`); }
    const rel = toPosix(relative(rootAbs, a));
    if (st.isDirectory()) {
      for (const f of walk(rootAbs, rel === '' ? '' : rel, excludes).files) if (isMarkdown(f)) found.add(f);
    } else {
      found.add(rel);
    }
  }
  return [...found].sort();
}
