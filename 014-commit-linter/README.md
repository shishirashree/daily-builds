# 014 · Commit Message Linter (cclint)

**▶ Live demo: https://shishirashree.github.io/daily-builds/014-commit-linter/** (runs in your browser, nothing is uploaded)

A [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) linter and `commit-msg` hook that does more than say "invalid": it points at the exact character that is wrong, explains why in plain words, and writes the corrected message for you. Python standard library only, no Node, no `npm install`.

```
$ git commit -m "Feat(UI) :  Added Dark mode."
✗ commit message has 4 errors, 3 warnings
   1 | Feat(UI) :  Added Dark mode.
     | ^ error type must be lower-case: 'feat', not 'Feat' [type-case]
     |      ^ warn  scope 'UI' should be lower-case kebab-case [scope-case]
     |        hint: e.g. '(ui)'
     |         ^ error no space before the colon [header-format]
     |           ^ error more than one space after the colon [header-format]
     |             ^ warn  subject should start with a lower-case letter [subject-case]
     |             ^ warn  write the subject in the imperative mood: 'add', not 'Added' [subject-imperative]
     |                            ^ error subject must not end with a full stop [subject-full-stop]

suggested message:
  feat(ui): add Dark mode
  (type 'Feat' → 'feat'; scope 'UI' → 'ui'; normalised spacing around the colon; ...)
```

## The problem

`git log --oneline` on most student and small-team projects reads like `fix`, `Fixed stuff`, `wip`, `Update README.md`, `final changes`. That history is useless for finding when a bug came in, for reviewing a pull request commit by commit, or for writing release notes. Conventional Commits (`feat(auth): add password reset`) fixes this and unlocks automatic changelogs and version bumps, but people bounce off it:

- **commitlint**, the usual tool, needs Node, `npm install`, a config file and husky in every repo, which is heavy for a Python, Go or Java project.
- Its errors are terse (`subject may not be empty [subject-empty]`) and it never tells you what the message *should* have been, so beginners get rejected, get frustrated and add `--no-verify`.
- Teams adopting the convention still have years of messy commits and no quick way to see how bad things are or which mistakes are most common.

## How this solves it

1. **`cclint check`** lints one message (the file git passes to the `commit-msg` hook, `-m "text"`, or stdin). Every problem is shown under the line it is on, with a caret at the column, a severity and a hint.
2. **A suggested message** is built from safe, mechanical fixes: type case and typos (`Feat`, `feature`, `bugfix`, `chroe`), colon spacing, empty `()`, full stops, `Added` → `add`, `Breaking changes:` → `BREAKING CHANGE:`, the missing blank line after the header. For plain English like `Fixed the login crash.` it guesses the type from the first verb and says it is a guess. `--fix` applies it to the file in place.
3. **`cclint install`** writes the `commit-msg` hook into the current repo (respecting `core.hooksPath`, refusing to overwrite someone else's hook without `--force`).
4. **`cclint range origin/main..HEAD`** lints every commit on a branch for CI, with `--format github` annotations and a pass percentage, grade and "most common problems" summary.

## Features

- Full message parsing as git sees it: `#` comment lines and everything under the `>8` scissors line (from `git commit -v`) are ignored; CRLF and BOM are handled.
- Header, body and footer per the spec, including `!` breaking markers, multi-line footer values and `Fixes #12`-style trailers.
- 20 rules (`cclint rules` lists them): type/scope/subject format, header length (72), body wrap (100, URLs exempt), imperative mood (~170 verbs, with real morphology so `process`, `address`, `status` are not flagged), vague subjects (`fix`, `changes`, `final`), WIP commits, unsquashed `fixup!`/`squash!` in CI, BREAKING CHANGE spelling, description and position.
- Merge commits and `Revert "..."` commits that git generates are skipped, not failed.
- Typos and aliases get "did you mean" suggestions (edit distance + an alias table).
- Config in `.cclint.toml` or `[tool.cclint]` in `pyproject.toml`: allowed types, an allowed scope list (with typo suggestions), `require_scope`, limits, subject case, rules to ignore, warnings as errors. Unknown keys and bad values are errors, not silently ignored.
- Text, JSON and GitHub Actions output; exit codes 0 (ok), 1 (problems), 2 (usage / git error).
- Zero dependencies; Python 3.11+.

## Install and run

```bash
cd 014-commit-linter

# lint a message
python -m cclint check -m "Fixed the crash when the cart is empty."
python -m cclint check samples/messages/bad-everything.txt

# install as the commit-msg hook of the repo you are in (add --fix to auto-correct)
cd /path/to/your/repo && PYTHONPATH=/path/to/014-commit-linter python -m cclint install
```

The simplest way to get a `cclint` command everywhere:

```bash
pip install ./014-commit-linter      # then: cclint check ..., cclint install, cclint range ...
```

`cclint install` writes a hook that calls the same Python and package location you ran it with, so it keeps working without activating a virtualenv.

In CI (GitHub Actions):

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- run: pip install ./014-commit-linter && cclint range origin/${{ github.base_ref }}..HEAD --format github
```

With the [pre-commit](https://pre-commit.com) framework, as a local hook:

```yaml
repos:
  - repo: local
    hooks:
      - id: cclint
        name: commit message (Conventional Commits)
        entry: cclint check
        language: system
        stages: [commit-msg]
```

(then `pre-commit install --hook-type commit-msg`).

Run the tests:

```bash
pip install -r requirements-dev.txt
python -m pytest -q
```

The tests include an end-to-end run that creates a throwaway git repo, installs the hook, checks that a bad commit is rejected, and lints the range.

## Example: grading a history

```
$ cclint range HEAD --quiet
✓ f025a61e feat(cart): show delivery date before checkout
✗ 490dfcd7 Fixed tests
✓ 59c2dcf0 fix(api): retry payment webhook on 503
✗ c0080f09 Feature - Added coupon codes

2/4 commits pass (50%, grade D)
most common problems: header-format ×2, subject-case ×2, subject-imperative ×1
```

## Configuration

`.cclint.toml` at the repo root (see `samples/.cclint.toml`), or the same keys under `[tool.cclint]` in `pyproject.toml`:

```toml
types = ["feat", "fix", "docs", "refactor", "perf", "test", "build", "ci", "chore", "revert"]
scopes = ["api", "cart", "checkout", "ui"]   # empty / missing = any scope
require-scope = false
header-max = 72
body-max-line = 100
subject-case = "lower"     # lower | upper | any
imperative = true
allow-fixup = true         # `range` always fails fixup! unless --allow-fixup
allow-wip = false
ignore = ["subject-case"]
warnings-as-errors = false
```

## Design notes and limitations

- **Fixes are conservative.** Only changes that cannot alter meaning are applied: case, spacing, punctuation, verb form, footer spelling. It never shortens a long header, invents a scope or a description, or rescues `wip` / `fix` / `minor changes` (a type in front of those would only hide the real problem).
- **Type inference is a guess** from the first verb and keywords (`Fixed` → fix, `Added` → feat, `readme` → docs) and is labelled as one. Read it before accepting.
- **Imperative mood** is checked with a verb list, not an NLP model, so rare verbs (`Memoized`) slip through. That trade keeps the hook instant and offline.
- **Footers** follow the spec: the last paragraph is the footer block if it starts with `Token: value` or `Token #value`; a value runs until the next token line.
- The browser demo's "grade a git log" mode only sees headers (`--oneline`); `cclint range` in a real repo also checks bodies and footers.
- `core.commentChar` other than `#` is not read from git config.

## Ideas to extend this

1. **Changelog generator:** group the passing commits of a range by type and BREAKING CHANGE into a Markdown release note, and compute the next semantic version (major/minor/patch).
2. **Learn the project's scopes:** read the existing history, propose a `scopes` list from the most-used ones, and suggest a scope for new commits from the staged file paths (`git diff --cached --name-only`).
3. **Interactive fixer:** when the hook rejects a message, offer `[a]ccept suggestion / [e]dit / [k]eep` on the terminal instead of failing outright.
