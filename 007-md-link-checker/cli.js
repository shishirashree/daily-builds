#!/usr/bin/env node
// mdlinkcheck — find dead links, missing files and broken #anchors in a folder of Markdown docs.

import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkDocs } from './src/check.js';
import { createNodeFs, findMarkdownFiles } from './src/fs-node.js';
import { formatText, formatJson, formatGithub } from './src/report.js';

const HELP = `Usage: mdlinkcheck [files or folders...] [options]

Checks every link in Markdown files: relative files exist (with the right case), #anchors
match a real heading, reference links are defined, and http(s) URLs still answer.

Options
  --offline             only check local files and anchors (no network)
  --root DIR            folder that "/absolute" links resolve to (default: current folder)
  --ignore REGEX        skip URLs matching REGEX (repeatable), e.g. --ignore "^https://localhost"
  --exclude GLOB        skip files/folders (repeatable), e.g. --exclude "drafts/**" --exclude CHANGELOG.md
                        node_modules, .git and virtualenvs are always skipped
  --format FORMAT       text (default), json, or github (annotations for GitHub Actions)
  --timeout SECONDS     per-request timeout for external URLs (default 10)
  --concurrency N       external requests in flight at once (default 8)
  --retries N           retries for timeouts, 429 and 5xx responses (default 2)
  --strict              exit 1 on warnings too
  --verbose             also list links that are fine
  -h, --help            show this help
  -v, --version         show version

Exit codes: 0 = no broken links, 1 = broken links found, 2 = bad arguments.

Silence a known-bad link with <!-- mdlinkcheck-disable-next-line --> on the line before it,
or wrap a section in <!-- mdlinkcheck-disable --> ... <!-- mdlinkcheck-enable -->.`;

export function parseArgs(argv) {
  const opts = { paths: [], ignore: [], exclude: [], format: 'text', timeout: 10, concurrency: 8, retries: 2, offline: false, strict: false, verbose: false, root: '.' };
  const needValue = (i, name) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${name} needs a value`);
    return argv[i + 1];
  };
  const num = (v, name, min) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw new Error(`${name} must be a number >= ${min}, got "${v}"`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--version': opts.version = true; break;
      case '--offline': opts.offline = true; break;
      case '--strict': opts.strict = true; break;
      case '--verbose': opts.verbose = true; break;
      case '--root': opts.root = needValue(i++, a); break;
      case '--ignore': {
        const v = needValue(i++, a);
        try { opts.ignore.push(new RegExp(v)); } catch (e) { throw new Error(`--ignore: invalid regular expression "${v}" (${e.message})`); }
        break;
      }
      case '--exclude': opts.exclude.push(needValue(i++, a)); break;
      case '--format': {
        const v = needValue(i++, a);
        if (!['text', 'json', 'github'].includes(v)) throw new Error(`--format must be text, json or github, got "${v}"`);
        opts.format = v;
        break;
      }
      case '--timeout': opts.timeout = num(needValue(i++, a), a, 1); break;
      case '--concurrency': opts.concurrency = Math.floor(num(needValue(i++, a), a, 1)); break;
      case '--retries': opts.retries = Math.floor(num(needValue(i++, a), a, 0)); break;
      default:
        if (a.startsWith('-') && a !== '-') throw new Error(`unknown option ${a} (see --help)`);
        opts.paths.push(a);
    }
  }
  return opts;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, fetchImpl = globalThis.fetch } = {}) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { stderr.write(`mdlinkcheck: ${e.message}\n`); return 2; }
  if (opts.help) { stdout.write(HELP + '\n'); return 0; }
  if (opts.version) {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
    stdout.write(pkg.version + '\n');
    return 0;
  }

  let files;
  try { files = findMarkdownFiles(opts.root, opts.paths, opts.exclude); } catch (e) { stderr.write(`mdlinkcheck: ${e.message}\n`); return 2; }
  if (!files.length) { stderr.write('mdlinkcheck: no Markdown files found\n'); return 2; }

  const fs = createNodeFs(opts.root);
  const showProgress = opts.format === 'text' && stderr.isTTY && !opts.offline;
  const { results, summary } = await checkDocs(fs, files, {
    external: !opts.offline,
    ignore: opts.ignore,
    fetchImpl,
    timeoutMs: opts.timeout * 1000,
    concurrency: opts.concurrency,
    retries: opts.retries,
    headers: { 'user-agent': 'mdlinkcheck/1.0 (+https://github.com/shishirashree/daily-builds)', accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    onProgress: showProgress ? (done, total) => stderr.write(`\rchecking external URLs ${done}/${total}`) : undefined,
  });
  if (showProgress && summary.externalUrls) stderr.write('\r\x1b[K');

  const out = opts.format === 'json' ? formatJson(results, summary)
    : opts.format === 'github' ? formatGithub(results, summary)
    : formatText(results, summary, { color: stdout.isTTY && !process.env.NO_COLOR, verbose: opts.verbose });
  stdout.write(out + '\n');
  return summary.errors || (opts.strict && summary.warnings) ? 1 : 0;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
