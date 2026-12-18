"""Rewrite a message so it passes, where the fix is mechanical and safe.

Things it will not invent: a shorter header, a missing description, a scope. Those stay as issues.
For a non-conventional header it *suggests* a type from the first verb ("Fixed ..." -> fix); the
hook only applies that with --fix, and always shows what it changed.
"""

from __future__ import annotations

import re

from .config import Config
from .lint import WIP_RE, _starts_acronym
from .parse import parse
from .words import INFER_TYPE, VAGUE, NON_IMPERATIVE, infer_type, suggest_type

LOOSE_TYPE_RE = re.compile(r"^\[?(?P<word>[A-Za-z]+)\]?(?:\((?P<scope>[^)]*)\))?\s*(?:[-:>|]\s*|\s+)(?P<rest>\S.*)$")


def _fix_subject(subject: str, cfg: Config, changes: list[str]) -> str:
    s = subject.strip()
    if not s:
        return s
    if s.endswith(".") and not s.endswith("..."):
        s = s.rstrip(".").rstrip()
        changes.append("removed the full stop at the end of the subject")
    if cfg.imperative:
        words = s.split(" ", 1)
        first = words[0].lower()
        base = NON_IMPERATIVE.get(first.strip(",:;"))
        if base and base != first:
            new = base.capitalize() if words[0][0].isupper() else base
            s = new + (" " + words[1] if len(words) > 1 else "")
            changes.append(f"'{words[0]}' → '{new}' (imperative mood)")
    if cfg.subject_case == "lower" and s[0].isupper() and not _starts_acronym(s):
        s = s[0].lower() + s[1:]
        changes.append("lower-cased the first letter of the subject")
    elif cfg.subject_case == "upper" and s[0].islower():
        s = s[0].upper() + s[1:]
        changes.append("capitalised the first letter of the subject")
    return s


def _header(t: str, scope: str | None, bang: bool, subject: str) -> str:
    return f"{t}{f'({scope})' if scope else ''}{'!' if bang else ''}: {subject}"


def fix_header(header: str, cfg: Config, changes: list[str]) -> str:
    c = parse(header)
    if c.kind != "normal":
        return header
    if c.conventional:
        t = c.type
        good = suggest_type(t, cfg.types)
        if good and good != t:
            changes.append(f"type '{t}' → '{good}'")
            t = good
        scope = c.scope
        if scope is not None:
            new = re.sub(r"\s*,\s*", ",", scope.strip())
            new = re.sub(r"[^a-z0-9._/,-]+", "-", new.lower()).strip("-")
            if new != scope or not new:
                changes.append(f"scope '{scope}' → '{new}'" if new else "removed the empty scope '()'")
            scope = new or None
        if c.space_before_colon or c.space_after_colon != " " or c.scope_malformed:
            changes.append("normalised spacing around the colon")
        return _header(t, scope, c.breaking_bang, _fix_subject(c.subject or "", cfg, changes))

    plain = re.sub(r"[^\w ]", "", header.lower()).strip()
    if plain in VAGUE or WIP_RE.match(header):
        return header  # nothing to rescue: a type in front of "wip" or "fix" would only hide the problem

    # Not conventional. "Feature - add x", "[FIX] crash", "feat add x" -> keep the user's type word.
    m = LOOSE_TYPE_RE.match(header)
    if m:
        word = m.group("word")
        exact = suggest_type(word, cfg.types)
        verb = NON_IMPERATIVE.get(word.lower(), word.lower())
        if exact and (word.lower() in cfg.types or verb not in INFER_TYPE):
            changes.append(f"'{header[:m.start('rest')].strip()}' → '{exact}:'")
            scope = (m.group("scope") or "").strip().lower() or None
            return _header(exact, scope, False, _fix_subject(m.group("rest"), cfg, changes))

    # Plain English ("Fixed the login crash on Android."): infer the type from the first verb.
    t = infer_type(header, cfg.types)
    subject = header.strip()
    words = subject.split(" ", 1)
    base = NON_IMPERATIVE.get(words[0].lower(), words[0].lower())
    if base == t and len(words) > 1:
        subject = words[1]  # "Fixed crash" -> "fix: crash", not "fix: fix crash"
    changes.append(f"added the type '{t}:' (guessed from the wording, check it)")
    return _header(t, None, False, _fix_subject(subject, cfg, changes))


def fix_message(text: str, cfg: Config | None = None, comment_char: str = "#") -> tuple[str, list[str]]:
    """Return (fixed message, list of human-readable changes). Comments and scissors are dropped."""
    cfg = cfg or Config()
    c = parse(text, comment_char)
    if c.kind != "normal" or not c.lines:
        return c.raw, []
    changes: list[str] = []
    lines = list(c.lines)
    lines[0] = fix_header(lines[0], cfg, changes)
    if len(lines) > 1 and lines[1].strip():
        lines.insert(1, "")
        changes.append("inserted a blank line after the header")
    out = []
    for line in lines:
        m = re.match(r"^(breaking[ -_]changes?)(:\s*)(.*)$", line, re.I)
        if m and m.group(1) not in ("BREAKING CHANGE", "BREAKING-CHANGE"):
            line = "BREAKING CHANGE: " + m.group(3)
            changes.append(f"'{m.group(1)}:' → 'BREAKING CHANGE:'")
        out.append(line)
    return "\n".join(out), changes
