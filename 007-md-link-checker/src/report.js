// Output formats: a readable report for people, JSON for scripts, and GitHub Actions annotations
// so broken links show up inline on the pull request diff.

const COLORS = { error: '\x1b[31m', warning: '\x1b[33m', ok: '\x1b[32m', skipped: '\x1b[90m', dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m' };

export function formatText(results, summary, { color = false, verbose = false } = {}) {
  const c = (k, s) => (color ? COLORS[k] + s + COLORS.reset : s);
  const shown = results.filter((r) => verbose || r.severity === 'error' || r.severity === 'warning');
  const lines = [];
  let current = null;
  for (const r of shown) {
    if (r.file !== current) {
      if (current !== null) lines.push('');
      lines.push(c('bold', r.file));
      current = r.file;
    }
    const tag = r.severity === 'error' ? 'error  ' : r.severity === 'warning' ? 'warning' : r.severity === 'ok' ? 'ok     ' : 'skipped';
    const loc = `${r.line}:${r.col}`.padEnd(8);
    lines.push(`  ${c('dim', loc)}${c(r.severity, tag)}  ${r.url}`);
    if (r.severity !== 'ok' || r.category === 'redirect') lines.push(`  ${' '.repeat(8)}         ${r.message}`);
    if (r.suggestion) lines.push(`  ${' '.repeat(8)}         did you mean: ${c('bold', r.suggestion)}`);
  }
  if (shown.length) lines.push('');
  const s = summary;
  const parts = [
    `${s.files} file${s.files === 1 ? '' : 's'}`,
    `${s.links} link${s.links === 1 ? '' : 's'} (${s.externalUrls} unique external URL${s.externalUrls === 1 ? '' : 's'})`,
  ];
  const verdict = s.errors
    ? c('error', `${s.errors} broken`)
    : c('ok', 'no broken links');
  lines.push(`${parts.join(', ')}: ${verdict}, ${s.warnings ? c('warning', `${s.warnings} warning${s.warnings === 1 ? '' : 's'}`) : '0 warnings'}${s.skipped ? `, ${s.skipped} skipped` : ''}`);
  return lines.join('\n');
}

export function formatJson(results, summary) {
  return JSON.stringify({ summary, results }, null, 2);
}

/** Escape a value for a GitHub Actions workflow command. */
const esc = (s, prop = false) => {
  let out = String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  if (prop) out = out.replace(/:/g, '%3A').replace(/,/g, '%2C');
  return out;
};

export function formatGithub(results, summary, { prefix = '' } = {}) {
  const lines = [];
  for (const r of results) {
    if (r.severity !== 'error' && r.severity !== 'warning') continue;
    const level = r.severity === 'error' ? 'error' : 'warning';
    const msg = `${r.url} — ${r.message}${r.suggestion ? ` (did you mean ${r.suggestion}?)` : ''}`;
    lines.push(`::${level} file=${esc(prefix + r.file, true)},line=${r.line},col=${r.col},title=${esc(r.severity === 'error' ? 'Broken link' : 'Link warning', true)}::${esc(msg)}`);
  }
  lines.push(formatText([], summary));
  return lines.join('\n');
}
