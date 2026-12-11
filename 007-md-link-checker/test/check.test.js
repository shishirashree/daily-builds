import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDocs, classifyUrl, relativePath } from '../src/check.js';
import { createMemoryFs } from '../src/fs-memory.js';
import { globToRegExp, closest, normalizePath } from '../src/util.js';

const problems = (res) => res.results.filter((r) => r.severity === 'error' || r.severity === 'warning')
  .map((r) => `${r.file}:${r.line} ${r.severity} ${r.category} ${r.url}${r.suggestion ? ' -> ' + r.suggestion : ''}`);

const docs = {
  'README.md': [
    '# Project', '',
    '[ok](docs/guide.md) [ok anchor](docs/guide.md#getting-started) [dir](docs/) [dir anchor](docs#docs-home)',
    '[typo anchor](docs/guide.md#geting-started) [case file](Docs/Guide.md) [no ext](docs/guide)',
    '[self](#project) [self bad](#nowhere) [abs](/docs/guide.md) [img](logo.png) [moved](setup.md)',
    '[line](src/app.js#L10-L20) [html](site/page.html#pricing) [html bad](site/page.html#plans)',
    '[mail](mailto:a@b.co) [bad mail](mailto:nobody) [empty]() [js](javascript:alert(1)) [disk](C:/Users/me/x.md)',
    '[ftp](ftp://files.example) [outside](../other/x.md) [anchor case](docs/guide.md#Getting-Started) [query](docs/guide.md?plain=1)',
    '[ref][r]', '', '[r]: docs/missing.md',
  ].join('\n'),
  'docs/guide.md': '# Guide\n\n## Getting started\n\nBack to [readme](../README.md#project).',
  'docs/README.md': '# Docs home',
  'docs/how-to/setup.md': '# Setup',
  'src/app.js': 'console.log(1)',
  'site/page.html': '<h2 id="pricing">Pricing</h2>',
  'logo.png': null,
};

test('local files, anchors, case mismatches and suggestions', async () => {
  const res = await checkDocs(createMemoryFs(docs), ['README.md', 'docs/guide.md'], { external: false });
  assert.deepEqual(problems(res), [
    'README.md:4 error missing-anchor docs/guide.md#geting-started -> #getting-started',
    'README.md:4 error case-mismatch Docs/Guide.md -> docs/guide.md',
    'README.md:4 error missing-file docs/guide -> guide.md',
    'README.md:5 error missing-anchor #nowhere',
    'README.md:5 error missing-file setup.md -> docs/how-to/setup.md',
    'README.md:6 error missing-anchor site/page.html#plans',
    'README.md:7 error mailto mailto:nobody',
    'README.md:7 error empty ',
    'README.md:7 warning javascript javascript:alert(1)',
    'README.md:7 error absolute-disk C:/Users/me/x.md',
    'README.md:8 warning outside ../other/x.md',
    'README.md:8 warning anchor-case docs/guide.md#Getting-Started -> #getting-started',
    'README.md:11 error missing-file docs/missing.md',
  ]);
  assert.equal(res.summary.errors, 10);
  assert.equal(res.summary.warnings, 3);
  assert.equal(res.summary.skipped, 1); // ftp:
});

test('case mismatch in a folder name is caught too', async () => {
  const fs = createMemoryFs({ 'a.md': '[x](Docs/guide.md)', 'docs/guide.md': '# G' });
  const res = await checkDocs(fs, ['a.md'], { external: false });
  assert.equal(res.results[0].category, 'case-mismatch');
  assert.equal(res.results[0].suggestion, 'docs/guide.md');
});

test('external links are checked once per URL and mapped back to every use', async () => {
  const calls = [];
  const fetchImpl = async (url, { method }) => {
    calls.push(`${method} ${url}`);
    const status = url.includes('dead') ? 404 : 200;
    return { status, url, headers: new Map(), body: null };
  };
  const fs = createMemoryFs({
    'a.md': '[x](https://ok.example/#frag) [y](https://ok.example/) [z](https://dead.example/page) [skip](https://localhost:3000)',
    'b.md': 'https://dead.example/page',
  });
  const res = await checkDocs(fs, ['a.md', 'b.md'], { fetchImpl, ignore: [/localhost/], retries: 0 });
  assert.deepEqual(calls.sort(), ['GET https://dead.example/page', 'HEAD https://dead.example/page', 'HEAD https://ok.example/']);
  assert.deepEqual(problems(res), ['a.md:1 error dead https://dead.example/page', 'b.md:1 error dead https://dead.example/page']);
  assert.equal(res.summary.externalUrls, 2);
  assert.equal(res.summary.skipped, 1);
});

test('offline mode skips external links', async () => {
  const fs = createMemoryFs({ 'a.md': '[x](https://example.com)' });
  const res = await checkDocs(fs, ['a.md'], { external: false });
  assert.equal(res.results[0].severity, 'skipped');
});

test('classifyUrl', () => {
  assert.deepEqual(classifyUrl('docs/a%20b.md?x=1#Some%20Thing'), { type: 'local', path: 'docs/a b.md', fragment: 'Some Thing' });
  assert.equal(classifyUrl('//cdn.example/x.js').url, 'https://cdn.example/x.js');
  assert.equal(classifyUrl('HTTPS://X.example').type, 'external');
  assert.equal(classifyUrl('tel:+911234').type, 'other');
  assert.equal(classifyUrl('#').type, 'anchor');
});

test('path helpers and globs', () => {
  assert.equal(normalizePath('a/./b/../c//d'), 'a/c/d');
  assert.equal(normalizePath('../x/../../y'), '../../y');
  assert.equal(relativePath('guide', 'images/badge.svg'), '../images/badge.svg');
  assert.equal(relativePath('', 'docs/a.md'), 'docs/a.md');
  assert.ok(globToRegExp('drafts/**').test('drafts/x/y.md'));
  assert.ok(globToRegExp('CHANGELOG.md').test('pkg/CHANGELOG.md'));
  assert.ok(!globToRegExp('/CHANGELOG.md').test('pkg/CHANGELOG.md'));
  assert.ok(globToRegExp('**/*.draft.md').test('a/b/c.draft.md'));
  assert.ok(!globToRegExp('*.md').test('a.mdx'));
  assert.equal(closest('instalation', ['installation', 'usage']), 'installation');
  assert.equal(closest('zzz', ['installation']), null);
});
