// An in-memory "file system" for the checker: a Map of path -> text (or null for files whose
// contents we don't need, like images). Used by the browser page and by the tests.

import { normalizePath, dirname, basename } from './util.js';

export function createMemoryFs(entries) {
  const files = new Map();
  for (const [p, text] of entries instanceof Map ? entries : Object.entries(entries)) files.set(normalizePath(p), text);
  const dirs = new Set(['']);
  for (const p of files.keys()) {
    for (let d = dirname(p); d; d = dirname(d)) dirs.add(d);
  }
  return {
    stat: (p) => (files.has(p) ? 'file' : dirs.has(p) ? 'dir' : null),
    readText: (p) => files.get(p) ?? null,
    list: (dir) => {
      const names = new Set();
      for (const p of [...files.keys(), ...dirs]) if (p && dirname(p) === dir) names.add(basename(p));
      return [...names];
    },
    allFiles: () => [...files.keys()],
    canSee: (p) => !p.startsWith('..'),
  };
}
