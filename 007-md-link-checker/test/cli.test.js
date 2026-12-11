import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { main, parseArgs } from '../cli.js';
import { formatGithub } from '../src/report.js';

const samples = fileURLToPath(new URL('../samples/docs', import.meta.url));
const sink = () => { const s = { text: '', write: (t) => { s.text += t; } }; return s; };

test('sample docs: offline run finds the planted problems and exits 1', async () => {
  const out = sink(); const err = sink();
  const code = await main([samples, '--root', samples, '--offline', '--format', 'json'], { stdout: out, stderr: err });
  assert.equal(code, 1);
  const { summary, results } = JSON.parse(out.text);
  assert.equal(summary.files, 7);
  const cats = results.filter((r) => r.severity === 'error').map((r) => r.category).sort();
  assert.deepEqual(cats, ['case-mismatch', 'mailto', 'missing-anchor', 'missing-file', 'missing-file', 'missing-file', 'missing-file', 'missing-file', 'undefined-ref']);
  assert.ok(!results.some((r) => r.url.includes('wiki.acme.internal')), 'disabled line is not checked');
});

test('clean docs exit 0; --strict turns warnings into failure', async () => {
  const guide = `${samples}/guide/upgrading.md`;
  assert.equal(await main([guide, '--root', samples, '--offline'], { stdout: sink(), stderr: sink() }), 0);
  const style = `${samples}/FAQ.md`;
  assert.equal(await main([style, '--root', samples, '--offline', '--strict'], { stdout: sink(), stderr: sink() }), 1);
});

test('bad arguments exit 2 with a message', async () => {
  for (const args of [['--format', 'xml'], ['--timeout', 'soon'], ['--ignore', '('], ['--bogus'], ['/no/such/dir']]) {
    const err = sink();
    assert.equal(await main(args, { stdout: sink(), stderr: err }), 2, args.join(' '));
    assert.match(err.text, /mdlinkcheck: /);
  }
  assert.throws(() => parseArgs(['--root']), /needs a value/);
});

test('github format emits escaped annotations', () => {
  const out = formatGithub([{ file: 'docs/a,b.md', line: 3, col: 5, url: 'x.md', severity: 'error', message: 'file not found: x.md', suggestion: 'y.md' }],
    { files: 1, links: 1, externalUrls: 0, errors: 1, warnings: 0, skipped: 0 });
  assert.match(out, /^::error file=docs\/a%2Cb.md,line=3,col=5,title=Broken link::x.md — file not found: x.md \(did you mean y.md\?\)/);
});
