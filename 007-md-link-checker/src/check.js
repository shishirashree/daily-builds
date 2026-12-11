// The checker itself. Works on any "file system" object, so the CLI (real disk) and the browser
// page (files the user picked) run exactly the same code:
//
//   fs.stat(path)     -> 'file' | 'dir' | null      (paths are POSIX, relative to the docs root)
//   fs.readText(path) -> string | null
//   fs.list(dir)      -> string[] names in that folder
//   fs.allFiles()     -> string[] every file path under the root (for "did it move?" hints)
//   fs.canSee(path)   -> false if the path is outside what this fs can know about

import { parseMarkdown, htmlIds } from './markdown.js';
import { checkUrls } from './external.js';
import { closest, dirname, basename, extname, joinPath, normalizePath, isMarkdown, isHtml } from './util.js';

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const LINE_ANCHOR = /^L\d+(C\d+)?(-L\d+(C\d+)?)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Split a link into path / fragment, and decide what kind of target it is. */
export function classifyUrl(url) {
  const u = url.trim();
  if (u === '') return { type: 'empty' };
  if (u.startsWith('#')) return { type: 'anchor', fragment: safeDecode(u.slice(1)) };
  if (u.startsWith('//')) return { type: 'external', url: 'https:' + u };
  const m = SCHEME.exec(u);
  if (m && !/^[a-z]:[\\/]/i.test(u)) {
    const scheme = m[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https') return { type: 'external', url: u };
    if (scheme === 'mailto') return { type: 'mailto', address: safeDecode(u.slice(7).split('?')[0]) };
    if (scheme === 'javascript') return { type: 'javascript' };
    return { type: 'other', scheme };
  }
  if (/^[a-z]:[\\/]/i.test(u) || u.startsWith('file:')) return { type: 'absolute-disk' };
  const hash = u.indexOf('#');
  const beforeHash = hash === -1 ? u : u.slice(0, hash);
  const fragment = hash === -1 ? null : safeDecode(u.slice(hash + 1));
  const path = safeDecode(beforeHash.split('?')[0]);
  return { type: 'local', path, fragment };
}

/** Parses each Markdown/HTML file at most once and remembers its anchors. */
class AnchorIndex {
  constructor(fs) { this.fs = fs; this.cache = new Map(); }
  get(path) {
    if (this.cache.has(path)) return this.cache.get(path);
    let ids = null;
    const text = this.fs.readText(path);
    if (text != null) {
      if (isMarkdown(path)) ids = new Set(parseMarkdown(text).anchors.keys());
      else if (isHtml(path)) ids = new Set(htmlIds(text));
    }
    this.cache.set(path, ids);
    return ids;
  }
}

function checkAnchor(fragment, targetPath, anchors, sameFile) {
  if (fragment === '' || fragment === 'top') return null;
  if (anchors === null) {
    return LINE_ANCHOR.test(fragment) || !(isMarkdown(targetPath) || isHtml(targetPath))
      ? null
      : { severity: 'warning', category: 'unreadable', message: `could not read ${targetPath} to verify #${fragment}` };
  }
  if (anchors.has(fragment)) return null;
  if (LINE_ANCHOR.test(fragment) && !isMarkdown(targetPath)) return null;
  const where = sameFile ? 'in this file' : `in ${targetPath}`;
  const ci = [...anchors].find((a) => a.toLowerCase() === fragment.toLowerCase());
  if (ci) {
    return { severity: 'warning', category: 'anchor-case', message: `#${fragment} only matches #${ci} ignoring case — GitHub tolerates it, most site generators and browsers do not`, suggestion: `#${ci}` };
  }
  const guess = closest(fragment, [...anchors]);
  return {
    severity: 'error',
    category: 'missing-anchor',
    message: `no heading or anchor #${fragment} ${where}`,
    suggestion: guess ? `#${guess}` : undefined,
  };
}

function checkLocal(target, fromFile, ctx) {
  const { fs, root } = ctx;
  if (target.path === '') return checkAnchor(target.fragment ?? '', fromFile, ctx.anchors.get(fromFile), true);
  const resolved = target.path.startsWith('/')
    ? joinPath(root, target.path.slice(1))
    : joinPath(dirname(fromFile), target.path);
  if (!fs.canSee(resolved)) {
    return { severity: 'warning', category: 'outside', message: `points outside the checked folder (${resolved}); not verified` };
  }
  const kind = fs.stat(resolved);
  if (!kind) {
    // Same name, different case: fine on Windows/macOS, a 404 on Linux servers and GitHub Pages.
    const names = fs.list(dirname(resolved));
    const fixed = findIgnoringCase(fs, resolved);
    if (fixed) {
      return { severity: 'error', category: 'case-mismatch', message: `${resolved} does not exist, ${fixed} does — case matters on Linux servers and GitHub Pages`, suggestion: relativePath(dirname(fromFile), fixed) };
    }
    if (!extname(resolved)) {
      for (const ext of ['.md', '.html']) {
        if (fs.stat(resolved + ext) === 'file') {
          return { severity: 'error', category: 'missing-file', message: `${resolved} does not exist (${resolved + ext} does — GitHub needs the extension)`, suggestion: basename(resolved) + ext };
        }
      }
    }
    let suggestion = closest(basename(resolved), names);
    if (!suggestion) {
      const moved = fs.allFiles().filter((f) => basename(f) === basename(resolved));
      if (moved.length === 1) suggestion = relativePath(dirname(fromFile), moved[0]);
    }
    return { severity: 'error', category: 'missing-file', message: `file not found: ${resolved}`, suggestion };
  }
  if (target.fragment == null) return null;
  let anchorFile = resolved;
  if (kind === 'dir') {
    const readme = fs.list(resolved).find((n) => /^readme\.(md|markdown)$/i.test(n));
    if (!readme) return null;
    anchorFile = joinPath(resolved, readme);
  }
  return checkAnchor(target.fragment, anchorFile, ctx.anchors.get(anchorFile), anchorFile === fromFile);
}

/** The real path that matches `path` when compared case-insensitively segment by segment, or null. */
function findIgnoringCase(fs, path) {
  let cur = '';
  for (const seg of path.split('/')) {
    if (seg === '..') { cur = joinPath(cur, '..'); continue; }
    const exact = joinPath(cur, seg);
    if (fs.stat(exact)) { cur = exact; continue; }
    const match = fs.list(cur).find((n) => n.toLowerCase() === seg.toLowerCase());
    if (!match) return null;
    cur = joinPath(cur, match);
  }
  return cur;
}

/** Relative path from folder `fromDir` to file `to` (both relative to the root). */
export function relativePath(fromDir, to) {
  const a = normalizePath(fromDir).split('/').filter(Boolean);
  const b = normalizePath(to).split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

/**
 * Check every link in `files` (Markdown paths relative to the fs root).
 *
 * options: external (bool), ignore (RegExp[]), fetchImpl, concurrency, timeoutMs, retries,
 *          onProgress(done, total, url)
 * Returns { results, summary } where results are
 *   { file, line, col, url, kind, severity: 'error'|'warning'|'ok'|'skipped', category, message, suggestion }
 */
export async function checkDocs(fs, files, options = {}) {
  const { external = true, ignore = [], root = '' } = options;
  const ctx = { fs, root, anchors: new AnchorIndex(fs) };
  const results = [];
  const pendingExternal = [];
  let linkCount = 0;

  for (const file of files) {
    const text = fs.readText(file);
    if (text == null) {
      results.push({ file, line: 0, col: 0, url: '', severity: 'error', category: 'unreadable', message: 'could not read file' });
      continue;
    }
    const doc = parseMarkdown(text);
    ctx.anchors.cache.set(file, new Set(doc.anchors.keys()));

    for (const ref of doc.undefinedRefs) {
      results.push({ file, line: ref.line, col: ref.col, url: `[${ref.text}][${ref.ref}]`, kind: ref.kind, severity: 'error', category: 'undefined-ref', message: `reference [${ref.ref}] is never defined, so this renders as plain text` });
    }

    for (const link of doc.links) {
      linkCount++;
      const base = { file, line: link.line, col: link.col, url: link.url, kind: link.kind };
      if (ignore.some((re) => re.test(link.url))) { results.push({ ...base, severity: 'skipped', category: 'ignored', message: 'matches --ignore' }); continue; }
      const t = classifyUrl(link.url);
      let verdict = null;
      switch (t.type) {
        case 'empty': verdict = { severity: 'error', category: 'empty', message: 'link has no target' }; break;
        case 'anchor': verdict = checkAnchor(t.fragment, file, ctx.anchors.get(file), true); break;
        case 'local': verdict = checkLocal(t, file, ctx); break;
        case 'mailto':
          verdict = EMAIL.test(t.address) ? null : { severity: 'error', category: 'mailto', message: `"${t.address}" is not a valid email address` };
          break;
        case 'javascript': verdict = { severity: 'warning', category: 'javascript', message: 'javascript: links are stripped by GitHub and most renderers' }; break;
        case 'absolute-disk': verdict = { severity: 'error', category: 'absolute-disk', message: 'points at a path on someone\'s own disk; use a relative link' }; break;
        case 'other': results.push({ ...base, severity: 'skipped', category: 'scheme', message: `${t.scheme}: links are not checked` }); continue;
        case 'external':
          if (!external) { results.push({ ...base, severity: 'skipped', category: 'offline', message: 'external links not checked (--offline)' }); continue; }
          pendingExternal.push({ ...base, requestUrl: t.url.split('#')[0] });
          continue;
      }
      results.push(verdict ? { ...base, ...verdict } : { ...base, severity: 'ok', category: 'ok', message: 'ok' });
    }
  }

  if (pendingExternal.length) {
    const verdicts = await checkUrls(pendingExternal.map((p) => p.requestUrl), {
      ...options,
      onResult: (url, v, done, total) => options.onProgress?.(done, total, url),
    });
    for (const p of pendingExternal) {
      const { requestUrl, ...base } = p;
      results.push({ ...base, ...verdicts.get(requestUrl) });
    }
  }

  results.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.col - b.col));
  const count = (sev) => results.filter((r) => r.severity === sev).length;
  const summary = {
    files: files.length,
    links: linkCount,
    externalUrls: new Set(pendingExternal.map((p) => p.requestUrl)).size,
    errors: count('error'),
    warnings: count('warning'),
    ok: count('ok'),
    skipped: count('skipped'),
  };
  return { results, summary };
}
