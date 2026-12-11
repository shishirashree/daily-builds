import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, trimBareUrl, maskInlineCode } from '../src/markdown.js';
import { Slugger, headingText, githubSlug } from '../src/slug.js';

const urls = (md) => parseMarkdown(md).links.map((l) => l.url);

test('GitHub-style heading slugs, including duplicates and punctuation', () => {
  const s = new Slugger();
  const got = ['Usage', 'Usage', 'Usage', 'Usage 1', 'Hello, World!', 'Q&A: what?', 'a - b', 'Café menu']
    .map((h) => s.slug(headingText(h)));
  assert.deepEqual(got, ['usage', 'usage-1', 'usage-2', 'usage-1-1', 'hello-world', 'qa-what', 'a---b', 'café-menu']);
  assert.equal(githubSlug(headingText('The `__init__` file')), 'the-__init__-file');
  assert.equal(githubSlug(headingText('_Emphasis_ and **bold** [link](x.md)')), 'emphasis-and-bold-link');
  assert.equal(githubSlug(headingText('Version 2.0.0')), 'version-200');
});

test('inline links, images, titles, angle brackets and parentheses in URLs', () => {
  assert.deepEqual(urls('See [a](a.md "Title") and ![img](i.png) and [b](<with space.md>) and [w](https://en.wikipedia.org/wiki/Foo_(bar)).'),
    ['a.md', 'i.png', 'with space.md', 'https://en.wikipedia.org/wiki/Foo_(bar)']);
});

test('badge pattern: image inside a link yields both, with columns', () => {
  const { links } = parseMarkdown('[![CI](https://img/badge.svg)](https://ci/run)');
  assert.deepEqual(links.map((l) => [l.kind, l.url, l.col]), [['link', 'https://ci/run', 1], ['image', 'https://img/badge.svg', 2]]);
});

test('code fences, inline code, HTML comments and front matter are ignored', () => {
  const md = [
    '---', 'link: [x](front.md)', '---',
    '```', '[no](fence.md)', '```',
    '~~~~md', '```', '[no](tilde.md)', '~~~~',
    'Use `[no](inline.md)` or ``[no](`double`.md)``.',
    '<!-- [no](comment.md)', 'still comment [no](c2.md) -->',
    '[yes](real.md)',
  ].join('\n');
  assert.deepEqual(urls(md), ['real.md']);
  assert.equal(maskInlineCode('a `b` c'), 'a     c');
});

test('reference links resolve to definitions; undefined full references are reported', () => {
  const md = [
    'Use [the docs][Docs] and [Docs][] and [docs] and [missing][nope] and [shortcut nobody defined].',
    '- [x] task lists are not links',
    '',
    '[docs]: ./docs.md "Docs"',
    '[later]:',
    '  https://example.com/next-line',
  ].join('\n');
  const r = parseMarkdown(md);
  assert.deepEqual(r.links.map((l) => [l.form, l.url, l.line, l.unused ?? false]),
    [['definition', './docs.md', 4, false], ['definition', 'https://example.com/next-line', 6, true]]);
  assert.deepEqual(r.undefinedRefs.map((u) => u.ref), ['nope']);
});

test('autolinks, bare URLs (with trailing punctuation trimmed) and raw HTML attributes', () => {
  const md = 'Go to <https://a.example/x>, https://b.example/page. and www.c.example! '
    + '<a href="d.md">d</a> <img src=\'e.png\'> (see https://f.example/y)';
  assert.deepEqual(urls(md), ['https://a.example/x', 'https://b.example/page', 'http://www.c.example', 'd.md', 'e.png', 'https://f.example/y']);
  assert.equal(trimBareUrl('https://x.example/a_(b))'), 'https://x.example/a_(b)');
});

test('anchors: ATX, setext, closing hashes, custom ids and HTML ids', () => {
  const md = ['# Title ##', 'Intro', '', 'Setext Two', '----------', '## API {#api-ref}', '<a name="legacy"></a>', '<h3 id="raw">Raw</h3>', '- item', '---'].join('\n');
  assert.deepEqual([...parseMarkdown(md).anchors.keys()], ['title', 'setext-two', 'api-ref', 'api', 'legacy', 'raw']);
});

test('disable directives silence links', () => {
  const md = ['<!-- mdlinkcheck-disable-next-line -->', '[a](a.md)', '[b](b.md)',
    '<!-- mdlinkcheck-disable -->', '[c](c.md)', '[d](d.md)', '<!-- mdlinkcheck-enable -->', '[e](e.md)'].join('\n');
  assert.deepEqual(urls(md), ['b.md', 'e.md']);
});

test('escaped brackets are not links and CRLF files parse', () => {
  assert.deepEqual(urls('\\[not](a.md)\r\n[yes](b.md)\r\n'), ['b.md']);
  assert.equal(parseMarkdown('x\r\n[yes](b.md)').links[0].line, 2);
});
