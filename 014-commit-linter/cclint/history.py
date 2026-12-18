"""Lint many commits at once (a branch in CI, or a pasted `git log`) and summarise the history."""

from __future__ import annotations

import re
import subprocess
from collections import Counter
from dataclasses import dataclass

from .config import Config
from .lint import Report, lint

FIELD, RECORD = "\x1f", "\x1e"
ONELINE_RE = re.compile(r"^(?:[*|\\/ ]+)?(?P<sha>[0-9a-f]{4,40})\s+(?:\((?P<refs>[^)]*)\)\s+)?(?P<subject>.*)$")


class GitError(RuntimeError):
    pass


@dataclass
class Entry:
    sha: str
    report: Report


def git_log(rev_range: str, max_count: int | None = None, cwd: str | None = None) -> list[tuple[str, str]]:
    cmd = ["git", "log", "--no-color", f"--format=%H{FIELD}%B{RECORD}"]
    if max_count:
        cmd.append(f"--max-count={max_count}")
    cmd += [rev_range, "--"]
    try:
        out = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=False)
    except FileNotFoundError:
        raise GitError("git is not installed or not on PATH") from None
    if out.returncode != 0:
        raise GitError(out.stderr.strip() or f"git log failed for '{rev_range}'")
    return parse_log(out.stdout)


def parse_log(text: str) -> list[tuple[str, str]]:
    commits = []
    for rec in text.split(RECORD):
        rec = rec.strip("\n")
        if not rec.strip():
            continue
        sha, _, body = rec.partition(FIELD)
        commits.append((sha.strip(), body))
    return commits


def parse_oneline(text: str) -> list[tuple[str, str]]:
    """Accept `git log --oneline` (optionally --graph/--decorate) output. Lines that don't parse are errors."""
    commits = []
    for n, line in enumerate(text.replace("\r\n", "\n").split("\n"), 1):
        if not line.strip() or re.fullmatch(r"[*|\\/ ]+", line):
            continue
        m = ONELINE_RE.match(line)
        if not m:
            raise ValueError(f"line {n}: expected '<hash> <subject>' as printed by git log --oneline, got: {line.strip()[:60]}")
        commits.append((m.group("sha"), m.group("subject")))
    return commits


def lint_many(commits: list[tuple[str, str]], cfg: Config) -> list[Entry]:
    return [Entry(sha, lint(msg, cfg)) for sha, msg in commits]


def summarize(entries: list[Entry]) -> dict:
    total = len(entries)
    checked = [e for e in entries if not e.report.skipped]
    passing = [e for e in checked if e.report.ok]
    clean = [e for e in passing if not e.report.warnings]
    types = Counter(e.report.commit.type.lower() for e in checked if e.report.commit.type and e.report.ok)
    rules = Counter(i.rule for e in checked for i in e.report.issues)
    breaking = sum(
        1 for e in passing
        if e.report.commit.breaking_bang or any(f.token.upper().startswith("BREAKING") for f in e.report.commit.footers)
    )
    pct = round(100 * len(passing) / len(checked)) if checked else 100
    grade = "A" if pct >= 95 else "B" if pct >= 80 else "C" if pct >= 60 else "D" if pct >= 40 else "F"
    return {
        "total": total,
        "skipped": total - len(checked),
        "checked": len(checked),
        "passing": len(passing),
        "clean": len(clean),
        "percent": pct,
        "grade": grade,
        "breaking": breaking,
        "types": types.most_common(),
        "rules": rules.most_common(),
    }
