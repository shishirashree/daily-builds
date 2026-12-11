# Markdown Broken Link Checker (`mdlinkcheck`)

**Live demo:** https://shishirashree.github.io/daily-builds/007-md-link-checker/

Find the links in a folder of Markdown docs that lead nowhere: missing files, paths with the wrong letter case, `#anchors` that match no heading, reference links that were never defined, and external URLs that now 404. Every problem comes with a line number and, where it can guess, the fix. Exit codes make it a one-line CI step.

## The problem

Docs rot quietly. Someone renames `Install.md` to `install.md`, merges two headings, or a blog you linked to shuts down, and nothing fails: the README still renders, the PR is green, and readers hit a 404 months later.

The worst breakages are invisible on the author's own machine:

- **Wrong case.** `[Upgrading](guide/Upgrading.md)` works on Windows and macOS (case-insensitive disks) but 404s on GitHub Pages and every Linux server.
- **Anchors.** `#troubleshooting` silently scrolls nowhere after the heading becomes "Troubleshoot". Nobody checks anchors by hand; there are too many.
- **Missing extensions.** `[docs](install)` works in some static site generators and is a 404 on GitHub.
- **Undefined references.** `[code of conduct][coc]` with no `[coc]: ...` line renders as plain bracketed text, not as a link.

Most link checkers only do external URLs (and hammer servers doing it), or need a whole docs framework installed.

## How this solves it

1. **Parses Markdown properly enough to trust**: skips fenced code, `inline code`, HTML comments and YAML front matter; understands nested brackets like badges `[![CI](badge.svg)](url)`, `<autolinks>`, bare URLs (trimming trailing punctuation the way GitHub does), `[text][ref]` / `[ref][]` / `[ref]` reference links, definitions whose URL is on the next line, and raw HTML `href` / `src` / `id` / `name`.
2. **Builds every file's anchors exactly like GitHub** (the `github-slugger` algorithm): punctuation dropped, `__init__` kept inside code, duplicate headings become `usage-1`, `usage-2`; plus `{#custom-id}` and HTML ids. `.html` targets are checked for `id`s; `#L10-L20` line links to code files are accepted.
3. **Checks local links on disk**: file or folder exists (a folder link with `#anchor` is checked against its README), case matches segment by segment, no absolute `C:/Users/...` paths, `/root-relative` links resolve against `--root`.
4. **Suggests fixes**: nearest heading for a typo'd anchor (`#instalation` → `#installation`), the extension GitHub needs, the correctly-cased path, the closest file name in the folder, or where a file moved to if exactly one file with that name exists elsewhere.
5. **Checks external URLs politely**: each unique URL once, limited concurrency, `HEAD` with a `GET` fallback (many servers wrongly refuse `HEAD`), retries with backoff for timeouts / 429 / 5xx honouring `Retry-After`. Results are classified: 404/410/DNS failure/refused/TLS errors are **broken**; 401/403 (login walls, bot blocking), 429 and timeouts are **warnings** so flaky sites don't fail your build.

## Features

- Zero dependencies, Node 18+, plain ES modules. The same `src/` code runs the CLI and the web page.
- Output as readable text, `--format json`, or `--format github` (annotations that show inline on the PR diff).
- Exit code `0` clean, `1` broken links (or warnings with `--strict`), `2` bad arguments.
- `--offline` for fast local-only checks (pre-commit hook), `--ignore REGEX` for URLs like `localhost`, `--exclude GLOB` for drafts.
- Silence a known-bad line with `<!-- mdlinkcheck-disable-next-line -->`, or a block with `<!-- mdlinkcheck-disable -->` … `<!-- mdlinkcheck-enable -->`.
- Web page: open a docs folder (or edit the sample), see one strip per file with each link marked at its line, click a mark to jump to it, edit and watch it re-check. Nothing is uploaded.

## Run it

```bash
cd 007-md-link-checker
npm test                                          # 25 tests (node:test), no install needed

# The sample docs: a made-up project with planted mistakes
node cli.js samples/docs --root samples/docs --offline

# Your repo: all Markdown under the current folder, external URLs included
node cli.js .

# Only some folders, skipping drafts and the changelog, JSON out
node cli.js docs README.md --exclude "drafts/**" --exclude CHANGELOG.md --format json
```

Behind a corporate proxy, Node's built-in `fetch` ignores `HTTPS_PROXY` unless you set `NODE_USE_ENV_PROXY=1` (Node 22.21+ / 24+).

### In GitHub Actions

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: node path/to/007-md-link-checker/cli.js . --format github --ignore "^https?://localhost"
```

Broken links then appear as red annotations on the changed lines of the pull request.

## Example output

```
$ node cli.js samples/docs --root samples/docs --offline
FAQ.md
  6:35    error    guide/install.md#troubleshooting
                   no heading or anchor #troubleshooting in guide/install.md
                   did you mean: #troubleshoot

README.md
  13:3    error    guide/Upgrading.md
                   guide/Upgrading.md does not exist, guide/upgrading.md does — case matters on Linux servers and GitHub Pages
                   did you mean: guide/upgrading.md
  16:3    error    CHANGELOG
                   CHANGELOG does not exist (CHANGELOG.md does — GitHub needs the extension)
                   did you mean: CHANGELOG.md
  23:1    error    images/settings.png
                   file not found: images/settings.png
  27:62   error    [code of conduct][coc]
                   reference [coc] is never defined, so this renders as plain text
  28:47   error    mailto:team-at-acme.example
                   "team-at-acme.example" is not a valid email address
  31:12   error    CODE_OF_CONDUCT.md
                   file not found: CODE_OF_CONDUCT.md

guide/configuration.md
  20:22   error    install
                   guide/install does not exist (guide/install.md does — GitHub needs the extension)
                   did you mean: install.md

guide/style.md
  5:35    error    badge.svg
                   file not found: guide/badge.svg
                   did you mean: ../images/badge.svg
  6:5     warning  ../FAQ.md#Does-It-Work-Offline
                   #Does-It-Work-Offline only matches #does-it-work-offline ignoring case — GitHub tolerates it, most site generators and browsers do not
                   did you mean: #does-it-work-offline

7 files, 43 links (0 unique external URLs): 9 broken, 1 warning, 3 skipped
```

## How it's built

| File | Role |
|------|------|
| `src/markdown.js` | Line scanner: masks code/comments/front matter, extracts links with line:col, definitions, anchors, undefined references |
| `src/slug.js` | GitHub heading → anchor algorithm, duplicate numbering |
| `src/check.js` | Classifies each link and checks it against a pluggable file-system interface; suggestions |
| `src/external.js` | URL checking: concurrency pool, HEAD→GET fallback, retries, outcome classification |
| `src/fs-node.js` / `src/fs-memory.js` | Real disk for the CLI; in-memory files for the browser and tests |
| `src/report.js` | text / JSON / GitHub annotation output |
| `cli.js` | Argument parsing, exit codes |
| `index.html` | Browser page using the same modules |

## Design notes and limitations

- It is a careful scanner, not a full CommonMark parser. Indented (4-space) code blocks are not detected, so a link-shaped string inside one is checked; use fenced code. Inline code spanning two lines is not masked.
- Anchor rules follow GitHub. Sites that slug differently (e.g. MkDocs' default, Hugo's) can produce different ids; `{#custom-id}` is honoured.
- In the browser, external URLs can only be probed with `no-cors` requests, which reveal whether a server answered, not its status code; real status checking is CLI-only.
- External anchors (`https://site/page#section`) are not verified, only the page.
- Results aren't cached between runs, so big doc sets re-check every URL each time.

## Ideas to extend this

1. **Cache external results** in a JSON file with a TTL so CI only re-checks URLs older than a week, and report links that started failing since the last run.
2. **`--fix` mode**: apply the unambiguous suggestions (case, missing `.md`, moved files) in place and print a diff.
3. **Check images properly**: flag images over a size budget and `alt` text that is missing or just the file name.
