"""Command line: `check` (the commit-msg hook), `range` (CI), `install` (writes the hook), `rules`."""

from __future__ import annotations

import argparse
import json
import os
import shlex
import stat
import subprocess
import sys

from . import __version__
from .config import Config, ConfigError, load_config
from .fix import fix_message
from .history import GitError, git_log, lint_many, summarize
from .lint import FIXABLE, Report, lint, report_dict

HOOK_MARK = "# installed by cclint"
RULES = [
    ("header-format", "error", "header is 'type(scope)!: subject' with one space after the colon"),
    ("header-max-length", "error", "header fits in header_max characters (72)"),
    ("type-enum", "error", "type is one of the allowed types; typos and aliases get a suggestion"),
    ("type-case", "error", "type is lower-case"),
    ("scope-case", "warning", "scope is lower-case kebab-case"),
    ("scope-enum", "error", "scope is in the configured list (only if `scopes` is set)"),
    ("scope-empty", "error", "no empty '()'; a scope is present if require_scope is on"),
    ("subject-empty", "error", "there is a subject after the colon"),
    ("subject-case", "warning", "subject starts lower-case (acronyms like API are fine)"),
    ("subject-full-stop", "error", "subject does not end with '.'"),
    ("subject-imperative", "warning", "subject starts 'add', not 'added' / 'adds' / 'adding'"),
    ("subject-vague", "warning", "subject is not just 'fix', 'update', 'changes', 'wip' ..."),
    ("no-wip", "error", "no WIP commits (allow_wip = true to permit)"),
    ("no-fixup", "error", "no unsquashed fixup!/squash! commits (only in `range`, or allow_fixup = false)"),
    ("body-leading-blank", "error", "blank line between header and body"),
    ("body-max-line-length", "warning", "body lines wrap at body_max_line (100); URLs exempt"),
    ("breaking-change-token", "error", "'BREAKING CHANGE:' spelled exactly (or BREAKING-CHANGE)"),
    ("breaking-change-description", "error", "BREAKING CHANGE footer says what breaks"),
    ("breaking-change-position", "error", "BREAKING CHANGE is in the footer paragraph, not the body"),
    ("message-empty", "error", "message is not empty"),
]


def _color(enabled: bool):
    def paint(code: str, s: str) -> str:
        return f"\033[{code}m{s}\033[0m" if enabled else s
    return paint


def format_report(r: Report, paint, show_fix: bool = True, cfg: Config | None = None) -> str:
    c = r.commit
    if r.skipped:
        return paint("2", f"skipped: {r.skipped}")
    out = []
    ne, nw = len(r.errors), len(r.warnings)
    if not r.issues:
        return paint("32", "✓ commit message follows Conventional Commits")
    head = paint("31;1", "✗") if not r.ok else paint("33;1", "!")
    parts = [f"{ne} error{'s' * (ne != 1)}"] if ne else []
    parts += [f"{nw} warning{'s' * (nw != 1)}"] if nw else []
    out.append(f"{head} commit message has {', '.join(parts)}")
    by_line: dict[int, list] = {}
    for i in r.issues:
        by_line.setdefault(i.line, []).append(i)
    for ln in sorted(by_line):
        text = c.lines[ln - 1] if 0 < ln <= len(c.lines) else ""
        out.append(paint("2", f"{ln:>4} | ") + text)
        for i in sorted(by_line[ln], key=lambda i: i.col):
            sev = paint("31", "error") if i.severity == "error" else paint("33", "warn ")
            out.append(paint("2", "     | ") + " " * min(i.col, 100) + paint("36", "^") + f" {sev} {i.message} " + paint("2", f"[{i.rule}]"))
            if i.hint:
                out.append(paint("2", "     |   ") + " " * min(i.col, 100) + paint("2", "hint: " + i.hint))
    if show_fix and any(i.fixable for i in r.issues):
        fixed, changes = fix_message(c.raw, cfg)
        if changes and fixed != c.raw:
            out.append("")
            out.append(paint("1", "suggested message:"))
            out += ["  " + paint("32", ln) for ln in fixed.split("\n")]
            out.append(paint("2", "  (" + "; ".join(changes) + ")"))
    return "\n".join(out)


def _read_message(args) -> tuple[str, str | None]:
    if args.message is not None:
        return args.message, None
    if args.file and args.file != "-":
        try:
            with open(args.file, encoding="utf-8", errors="replace") as fh:
                return fh.read(), args.file
        except OSError as exc:
            raise SystemExit(f"cclint: cannot read {args.file}: {exc.strerror}")
    if sys.stdin.isatty():
        raise SystemExit("cclint: give a message file, -m 'message', or pipe a message on stdin")
    return sys.stdin.read(), None


def _config(args) -> Config:
    try:
        cfg = load_config(args.config)
    except (ConfigError, OSError) as exc:
        raise SystemExit(f"cclint: config error: {exc}")
    if getattr(args, "strict", False):
        cfg.warnings_as_errors = True
    return cfg


def cmd_check(args, paint) -> int:
    cfg = _config(args)
    text, path = _read_message(args)
    r = lint(text, cfg)
    applied: list[str] = []
    if args.fix and not r.ok or args.fix and r.warnings:
        fixed, applied = fix_message(text, cfg)
        if applied:
            if path:
                with open(path, "w", encoding="utf-8") as fh:
                    fh.write(fixed + "\n")
            else:
                print(fixed)
            r = lint(fixed, cfg)
    if args.format == "json":
        d = report_dict(r)
        d["fixed"] = applied
        print(json.dumps(d, ensure_ascii=False, indent=2))
    else:
        if applied:
            print(paint("32", "fixed: ") + "; ".join(applied), file=sys.stderr)
        if r.issues or r.skipped or not args.quiet:
            print(format_report(r, paint, show_fix=not args.fix, cfg=cfg), file=sys.stderr)
        if not r.ok and path:
            print(paint("2", f"\nyour message was kept in {path}; edit it with: git commit -e -F {shlex.quote(path)}"), file=sys.stderr)
    return 0 if r.ok else 1


def cmd_range(args, paint) -> int:
    cfg = _config(args)
    cfg.allow_fixup = args.allow_fixup
    try:
        commits = git_log(args.range, args.max_count)
    except GitError as exc:
        print(f"cclint: {exc}", file=sys.stderr)
        return 2
    entries = lint_many(commits, cfg)
    s = summarize(entries)
    if args.format == "json":
        print(json.dumps({"summary": s, "commits": [dict(sha=e.sha, **report_dict(e.report)) for e in entries]},
                         ensure_ascii=False, indent=2))
        return 0 if s["passing"] == s["checked"] else 1
    for e in entries:
        r = e.report
        if args.format == "github":
            for i in r.issues:
                level = "error" if i.severity == "error" else "warning"
                print(f"::{level} title=cclint {i.rule}::{e.sha[:8]} '{r.commit.header}': {i.message}")
            continue
        mark = paint("2", "·") if r.skipped else paint("32", "✓") if r.ok and not r.warnings else paint("33", "!") if r.ok else paint("31", "✗")
        print(f"{mark} {paint('33', e.sha[:8])} {r.commit.header}")
        if r.issues and not args.quiet:
            for i in r.issues:
                print(paint("2", "           ") + (paint("31", "error ") if i.severity == "error" else paint("33", "warn  ")) + i.message + paint("2", f" [{i.rule}]"))
    if args.format != "github":
        print()
        print(f"{s['passing']}/{s['checked']} commits pass ({s['percent']}%, grade {s['grade']})"
              + (f", {s['skipped']} merge/revert skipped" if s["skipped"] else "")
              + (f", {s['breaking']} breaking" if s["breaking"] else ""))
        if s["rules"]:
            print("most common problems: " + ", ".join(f"{k} ×{v}" for k, v in s["rules"][:4]))
    return 0 if s["passing"] == s["checked"] else 1


def hook_script(fix: bool) -> str:
    pkg_parent = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return (
        "#!/bin/sh\n"
        f"{HOOK_MARK} {__version__}; remove this file to uninstall\n"
        f'PYTHONPATH={shlex.quote(pkg_parent)}"${{PYTHONPATH:+:$PYTHONPATH}}" '
        f'exec {shlex.quote(sys.executable)} -m cclint check{" --fix" if fix else ""} "$1"\n'
    )


def cmd_install(args, paint) -> int:
    try:
        hooks = subprocess.run(["git", "rev-parse", "--git-path", "hooks"], capture_output=True, text=True, check=True).stdout.strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        print("cclint: not inside a git repository", file=sys.stderr)
        return 2
    os.makedirs(hooks, exist_ok=True)
    path = os.path.join(hooks, "commit-msg")
    if os.path.exists(path) and not args.force:
        with open(path, encoding="utf-8", errors="replace") as fh:
            if HOOK_MARK not in fh.read():
                print(f"cclint: {path} already exists and was not written by cclint; use --force to replace it", file=sys.stderr)
                return 1
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(hook_script(args.fix))
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    print(paint("32", "installed ") + path + (" (auto-fix on)" if args.fix else ""))
    return 0


def cmd_rules(args, paint) -> int:
    for rule, sev, desc in RULES:
        print(f"{rule:<28} {sev:<8} {'fix ' if rule in FIXABLE else '    '}{desc}")
    print("\nswitch any rule off with: ignore = [\"rule-id\"] in .cclint.toml or [tool.cclint]")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="cclint", description="Conventional Commits linter with fix suggestions.")
    p.add_argument("--version", action="version", version=f"cclint {__version__}")
    p.add_argument("--color", choices=["auto", "always", "never"], default="auto")
    sub = p.add_subparsers(dest="cmd", required=True)

    c = sub.add_parser("check", help="lint one message (commit-msg hook: cclint check .git/COMMIT_EDITMSG)")
    c.add_argument("file", nargs="?", help="message file, or - for stdin")
    c.add_argument("-m", "--message", help="lint this text instead of a file")
    c.add_argument("--fix", action="store_true", help="apply safe fixes (rewrites the file in place)")
    c.add_argument("--strict", action="store_true", help="treat warnings as errors")
    c.add_argument("--format", choices=["text", "json"], default="text")
    c.add_argument("--config", help="path to .cclint.toml or pyproject.toml")
    c.add_argument("-q", "--quiet", action="store_true", help="print nothing when the message is clean")

    r = sub.add_parser("range", help="lint every commit in a range, e.g. origin/main..HEAD (for CI)")
    r.add_argument("range", nargs="?", default="HEAD")
    r.add_argument("-n", "--max-count", type=int, default=None)
    r.add_argument("--allow-fixup", action="store_true", help="don't fail on fixup!/squash! commits")
    r.add_argument("--strict", action="store_true")
    r.add_argument("--format", choices=["text", "json", "github"], default="text")
    r.add_argument("--config")
    r.add_argument("-q", "--quiet", action="store_true", help="only list commits, not every issue")

    i = sub.add_parser("install", help="install as this repository's commit-msg hook")
    i.add_argument("--fix", action="store_true", help="hook auto-applies safe fixes")
    i.add_argument("--force", action="store_true", help="replace an existing commit-msg hook")

    sub.add_parser("rules", help="list every rule")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    use_color = args.color == "always" or (args.color == "auto" and sys.stderr.isatty() and not os.environ.get("NO_COLOR"))
    paint = _color(use_color)
    return {"check": cmd_check, "range": cmd_range, "install": cmd_install, "rules": cmd_rules}[args.cmd](args, paint)
