// Pulls every link target and every anchor out of a Markdown file, with line and column numbers.
//
// Not a full CommonMark renderer: it is a careful line scanner that knows the parts that matter for
// links — fenced code, inline code, HTML comments and front matter are skipped; nested brackets,
// badges like [![alt](img)](url), <autolinks>, bare URLs, reference definitions and raw HTML
// href/src/id attributes are understood.

import { Slugger, headingText } from './slug.js';

const DIRECTIVE = /^\s*mdlinkcheck-(disable-next-line|disable|enable)\s*$/;

/** Normalise a reference label the way CommonMark does: case-fold and collapse whitespace. */
export const normalizeLabel = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

const blank = (s) => ' '.repeat(s.length);

/**
 * Pass 1 — which lines are not prose: front matter, fenced code, HTML comments.
 * Returns the text with those regions blanked (columns preserved), plus lines switched off by
 * <!-- mdlinkcheck-disable* --> comments.
 */
function maskBlocks(lines) {
  const out = lines.slice();
  const inBlock = new Array(lines.length).fill(false);
  const disabled = new Set();
  let i = 0;

  if (lines[0] !== undefined && /^---\s*$/.test(lines[0])) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[j])) {
        for (let k = 0; k <= j; k++) { out[k] = blank(lines[k]); inBlock[k] = true; }
        i = j + 1;
        break;
      }
    }
  }

  let fence = null;          // { char, len }
  let inComment = false;
  let disableRange = false;
  let disableNext = false;

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      out[i] = blank(line); inBlock[i] = true;
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (m && m[1][0] === fence.char && m[1].length >= fence.len) fence = null;
      continue;
    }
    if (!inComment) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        fence = { char: m[1][0], len: m[1].length };
        out[i] = blank(line); inBlock[i] = true;
        continue;
      }
    }

    if (disableRange || disableNext) disabled.add(i);
    disableNext = false;

    // HTML comments, possibly spanning lines. Directives live inside them.
    let s = line;
    let pos = 0;
    let result = '';
    while (pos < s.length) {
      if (inComment) {
        const end = s.indexOf('-->', pos);
        const body = end === -1 ? s.slice(pos) : s.slice(pos, end + 3);
        result += blank(body);
        if (end === -1) { pos = s.length; break; }
        inComment = false;
        pos = end + 3;
      } else {
        const start = s.indexOf('<!--', pos);
        if (start === -1) { result += s.slice(pos); break; }
        result += s.slice(pos, start);
        const end = s.indexOf('-->', start + 4);
        const text = end === -1 ? s.slice(start + 4) : s.slice(start + 4, end);
        const d = DIRECTIVE.exec(text);
        if (d) {
          if (d[1] === 'disable-next-line') disableNext = true;
          else if (d[1] === 'disable') { disableRange = true; disabled.add(i); }
          else { disableRange = false; disabled.delete(i); }
        }
        if (end === -1) { result += blank(s.slice(start)); inComment = true; pos = s.length; }
        else { result += blank(s.slice(start, end + 3)); pos = end + 3; }
      }
    }
    out[i] = result;
    if (inComment && result.trim() === '') inBlock[i] = true;
  }
  return { masked: out, inBlock, disabled };
}

/** Blank out `inline code` spans (a run of N backticks closes only on another run of exactly N). */
export function maskInlineCode(s) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\' && s[i + 1] === '`') { out += s.slice(i, i + 2); i += 2; continue; }
    if (s[i] !== '`') { out += s[i++]; continue; }
    let j = i;
    while (s[j] === '`') j++;
    const run = j - i;
    let k = j;
    let close = -1;
    while (k < s.length) {
      if (s[k] !== '`') { k++; continue; }
      let e = k;
      while (s[e] === '`') e++;
      if (e - k === run) { close = e; break; }
      k = e;
    }
    if (close === -1) { out += s.slice(i, j); i = j; continue; }
    out += blank(s.slice(i, close));
    i = close;
  }
  return out;
}

/** Index of the `]` matching the `[` at `open`, honouring nesting and backslash escapes; -1 if none. */
function findClose(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '[') depth++;
    else if (s[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

/** Parse `(dest "title")` starting just after the `(`. Returns { url, end } or null. */
function parseDestination(s, j) {
  while (s[j] === ' ' || s[j] === '\t') j++;
  let url = '';
  if (s[j] === '<') {
    const end = s.indexOf('>', j + 1);
    if (end === -1) return null;
    url = s.slice(j + 1, end);
    j = end + 1;
  } else {
    let depth = 0;
    const start = j;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\') { j += 2; continue; }
      if (c === ' ' || c === '\t') break;
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      j++;
    }
    url = s.slice(start, j).replace(/\\([()\\])/g, '$1');
  }
  while (s[j] === ' ' || s[j] === '\t') j++;
  const q = s[j];
  if (q === '"' || q === "'" || q === '(') {
    const closeQ = q === '(' ? ')' : q;
    const end = s.indexOf(closeQ, j + 1);
    if (end === -1) return null;
    j = end + 1;
    while (s[j] === ' ' || s[j] === '\t') j++;
  }
  if (s[j] !== ')') return null;
  return { url, end: j + 1 };
}

/** Find [text](url), ![alt](src), [text][ref], [text][] and [shortcut] in one (masked) line. */
function scanBrackets(s, offset, line, out, spans) {
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\') { i += 2; continue; }
    if (s[i] !== '[') { i++; continue; }
    const image = i > 0 && s[i - 1] === '!';
    const close = findClose(s, i);
    if (close === -1) { i++; continue; }
    const label = s.slice(i + 1, close);
    const startCol = offset + (image ? i - 1 : i);
    const kind = image ? 'image' : 'link';

    if (s[close + 1] === '(') {
      const dest = parseDestination(s, close + 2);
      if (dest) {
        out.push({ kind, form: 'inline', url: dest.url, text: label, line, col: startCol + 1 });
        spans.push([startCol, offset + dest.end]);
        scanBrackets(label, offset + i + 1, line, out, []);
        i = dest.end;
        continue;
      }
    } else if (s[close + 1] === '[') {
      const end = s.indexOf(']', close + 2);
      if (end !== -1 && !s.slice(close + 2, end).includes('[')) {
        const ref = s.slice(close + 2, end) || label;
        out.push({ kind, form: 'reference', ref: normalizeLabel(ref), text: label, line, col: startCol + 1 });
        spans.push([startCol, offset + end + 1]);
        scanBrackets(label, offset + i + 1, line, out, []);
        i = end + 1;
        continue;
      }
    } else if (!/^\s*[xX ]?\s*$/.test(label) && !label.startsWith('^')) {
      // [shortcut] is only a link if a definition exists; resolved later, never an error on its own.
      out.push({ kind, form: 'shortcut', ref: normalizeLabel(label), text: label, line, col: startCol + 1 });
      scanBrackets(label, offset + i + 1, line, out, []);
      i = close + 1;
      continue;
    }
    i++;
  }
}

const HTML_LINK = /<(a|img|source|link|iframe|video|audio|script)\b[^>]*?\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const HTML_ID = /<[a-z][a-z0-9-]*\b[^>]*?\s(id|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const AUTOLINK = /<((?:https?|ftp|mailto):[^\s<>]*)>/gi;
const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

/** Trim punctuation GFM leaves outside a bare URL: trailing `.,:;!?*_~'"` and unbalanced `)`. */
export function trimBareUrl(url) {
  let u = url.replace(/[.,:;!?*_~'"]+$/, '');
  while (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) {
    u = u.slice(0, -1).replace(/[.,:;!?*_~'"]+$/, '');
  }
  return u;
}

function applySpans(s, spans) {
  let out = s;
  for (const [a, b] of spans) out = out.slice(0, a) + ' '.repeat(Math.max(0, b - a)) + out.slice(b);
  return out;
}

/** Anchor ids found in raw HTML (`id="..."`, `<a name="...">`). Used for .html files too. */
export function htmlIds(text) {
  const ids = [];
  for (const m of text.matchAll(HTML_ID)) ids.push(m[2] ?? m[3] ?? m[4]);
  return ids;
}

/**
 * Parse one Markdown document.
 * @returns {{ links: object[], definitions: Map<string, object>, anchors: Map<string, number>,
 *             undefinedRefs: object[] }}
 *   links: { kind: 'link'|'image', form, url, text, line, col }, 1-based line/col.
 *   anchors: id -> line it is defined on.
 */
export function parseMarkdown(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const { masked, inBlock, disabled } = maskBlocks(lines);
  const raw = [];
  const definitions = new Map();
  const anchors = new Map();
  const slugger = new Slugger();
  const addAnchor = (id, line) => { if (id && !anchors.has(id)) anchors.set(id, line); };

  let skipNext = false;
  for (let i = 0; i < lines.length; i++) {
    if (inBlock[i]) continue;
    if (skipNext) { skipNext = false; continue; }
    const lineNo = i + 1;
    const off = disabled.has(i);
    let s = maskInlineCode(masked[i]);

    // Headings → anchors (from the original text, so `code` in headings counts).
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(masked[i]);
    const next = masked[i + 1];
    let headingRaw = null;
    if (atx) headingRaw = atx[2] ?? '';
    else if (next !== undefined && !inBlock[i + 1] && s.trim() !== '' &&
             /^ {0,3}(=+|-+)[ \t]*$/.test(next) && !/^ {0,3}([-*+]|\d+[.)]|>|\|)/.test(s) &&
             !/^ {0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(s)) {
      headingRaw = masked[i].trim();
    }
    if (headingRaw !== null) {
      const custom = /\s*\{#([^}\s]+)\}\s*$/.exec(headingRaw);
      if (custom) { addAnchor(custom[1], lineNo); headingRaw = headingRaw.slice(0, custom.index); }
      addAnchor(slugger.slug(headingText(headingRaw)), lineNo);
    }
    for (const id of htmlIds(s)) addAnchor(id, lineNo);

    // Reference definition: [label]: url "title"   (url may be on the next line)
    const def = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(<[^>]*>|\S+)?/.exec(s);
    if (def && !def[1].startsWith('^')) {
      let url = def[2];
      let dLine = lineNo;
      let col = def.index + def[0].length - (url ? url.length : 0) + 1;
      if (!url && i + 1 < lines.length) {
        const m = /^\s*(<[^>]*>|\S+)/.exec(masked[i + 1]);
        if (m) { url = m[1]; dLine = lineNo + 1; col = m.index + m[0].length - m[1].length + 1; skipNext = true; }
      }
      if (url !== undefined) {
        url = url.replace(/^<|>$/g, '');
        const label = normalizeLabel(def[1]);
        if (!definitions.has(label)) {
          definitions.set(label, { label: def[1], url, line: dLine, col, disabled: off, used: false });
        }
        continue;
      }
    }

    const found = [];
    const spans = [];
    scanBrackets(s, 0, lineNo, found, spans);
    s = applySpans(s, spans);

    for (const m of s.matchAll(AUTOLINK)) {
      found.push({ kind: 'link', form: 'autolink', url: m[1], line: lineNo, col: m.index + 1 });
      spans.push([m.index, m.index + m[0].length]);
    }
    for (const m of s.matchAll(HTML_LINK)) {
      const url = m[3] ?? m[4] ?? m[5];
      found.push({ kind: m[1].toLowerCase() === 'a' ? 'link' : 'image', form: 'html', url, line: lineNo, col: m.index + 1 });
      spans.push([m.index, m.index + m[0].length]);
    }
    s = applySpans(s, spans);
    for (const m of s.matchAll(BARE_URL)) {
      let url = trimBareUrl(m[0]);
      if (/^www\./i.test(url)) url = 'http://' + url;
      if (url.length > 'https://'.length) found.push({ kind: 'link', form: 'bare', url, line: lineNo, col: m.index + 1 });
    }
    for (const l of found) { l.disabled = off; raw.push(l); }
  }

  // Resolve references against definitions now that the whole file has been read.
  const links = [];
  const undefinedRefs = [];
  for (const l of raw) {
    if (l.form === 'reference' || l.form === 'shortcut') {
      const d = definitions.get(l.ref);
      if (d) { d.used = true; continue; }        // the definition line is what gets checked
      if (l.form === 'reference' && !l.disabled) undefinedRefs.push(l);
      continue;
    }
    links.push(l);
  }
  for (const d of definitions.values()) {
    links.push({ kind: 'link', form: 'definition', url: d.url, text: d.label, line: d.line, col: d.col, disabled: d.disabled, unused: !d.used });
  }
  links.sort((a, b) => a.line - b.line || a.col - b.col);
  return { links: links.filter((l) => !l.disabled), definitions, anchors, undefinedRefs };
}
