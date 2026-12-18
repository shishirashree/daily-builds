"""Split a commit message into header, body and footers the way the Conventional Commits spec does.

The header parser is deliberately forgiving: it records *what* is there (a capitalised type, a
missing space after the colon, a space before it) so the rules can explain the exact mistake
instead of just saying "does not match".
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

SCISSORS = "# ------------------------ >8 ------------------------"

# type, optional (scope), optional !, colon, subject. Each piece captured loosely.
HEADER_RE = re.compile(
    r"^(?P<type>[A-Za-z][\w-]*)"
    r"(?P<scope_open>\s*\()?(?P<scope>[^()]*?)(?P<scope_close>\))?"
    r"(?P<bang>!)?"
    r"(?P<pre>\s*)(?P<colon>:)(?P<post>\s*)(?P<subject>.*)$"
)
FOOTER_RE = re.compile(r"^(?P<token>BREAKING[ -]CHANGES?|[A-Za-z][\w-]*)(?P<sep>: | #)(?P<value>.*)$", re.I)
MERGE_RE = re.compile(r"^(Merge (branch|pull request|remote-tracking branch|tag|commit) |Merged? .* into )")
REVERT_RE = re.compile(r'^Revert ".*"$')
AUTOSQUASH_RE = re.compile(r"^(fixup|squash|amend)! ")


@dataclass
class Footer:
    token: str
    value: str
    line: int  # 1-based line number in the cleaned message


@dataclass
class Commit:
    raw: str
    lines: list[str]
    header: str
    type: str | None = None
    scope: str | None = None
    breaking_bang: bool = False
    subject: str | None = None
    subject_col: int = 0           # 0-based column where the subject starts
    colon_col: int = -1
    space_before_colon: bool = False
    space_after_colon: str = " "
    scope_malformed: bool = False
    body: list[str] = field(default_factory=list)
    body_start: int = 0            # 1-based line of first body line (0 = no body)
    footers: list[Footer] = field(default_factory=list)
    footer_start: int = 0
    kind: str = "normal"           # normal, merge, revert, autosquash, empty

    @property
    def conventional(self) -> bool:
        return self.type is not None


def clean_message(text: str, comment_char: str = "#") -> str:
    """Do what git does with the message file: drop comment lines and everything below the scissors."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    out = []
    for line in text.split("\n"):
        if line.rstrip() == SCISSORS.replace("#", comment_char, 1):
            break
        if comment_char and line.startswith(comment_char):
            continue
        out.append(line.rstrip())
    while out and not out[0].strip():
        out.pop(0)
    while out and not out[-1].strip():
        out.pop()
    return "\n".join(out)


def _split_paragraphs(lines: list[str], start: int) -> list[tuple[int, list[str]]]:
    paras, cur, cur_start = [], [], 0
    for i in range(start, len(lines)):
        if lines[i].strip():
            if not cur:
                cur_start = i
            cur.append(lines[i])
        elif cur:
            paras.append((cur_start, cur))
            cur = []
    if cur:
        paras.append((cur_start, cur))
    return paras


def _parse_footers(para: list[str], first_line: int) -> list[Footer] | None:
    """Return footers if the paragraph starts with a trailer ("Token: value" / "Token #ref"), else None."""
    footers: list[Footer] = []
    for offset, line in enumerate(para):
        m = FOOTER_RE.match(line)
        if m and not (m.group("sep") == " #" and m.group("token").lower() == "breaking"):
            footers.append(Footer(m.group("token"), m.group("value").strip(), first_line + offset + 1))
        elif footers:  # spec: a footer's value runs until the next "token: " line
            footers[-1].value += "\n" + line.strip()
        else:
            return None
    return footers


def parse(text: str, comment_char: str = "#") -> Commit:
    cleaned = clean_message(text, comment_char)
    lines = cleaned.split("\n") if cleaned else []
    header = lines[0] if lines else ""
    c = Commit(raw=cleaned, lines=lines, header=header)
    if not header.strip():
        c.kind = "empty"
        return c
    if MERGE_RE.match(header):
        c.kind = "merge"
    elif REVERT_RE.match(header):
        c.kind = "revert"
    elif AUTOSQUASH_RE.match(header):
        c.kind = "autosquash"

    m = HEADER_RE.match(header)
    if m and c.kind == "normal":
        has_open, has_close = bool(m.group("scope_open")), bool(m.group("scope_close"))
        c.type = m.group("type")
        if has_open or has_close:
            c.scope = m.group("scope")
            c.scope_malformed = has_open != has_close or m.group("scope_open").startswith(" ")
        c.breaking_bang = bool(m.group("bang"))
        c.colon_col = m.start("colon")
        c.space_before_colon = bool(m.group("pre"))
        c.space_after_colon = m.group("post")
        c.subject = m.group("subject")
        c.subject_col = m.start("subject")

    # Body and footers: everything after the header. The last paragraph is the footer block
    # if every line in it looks like a git trailer.
    paras = _split_paragraphs(lines, 1)
    if paras:
        last_start, last = paras[-1]
        footers = _parse_footers(last, last_start)
        if footers is not None:
            c.footers = footers
            c.footer_start = last_start + 1
            paras = paras[:-1]
    if len(lines) > 1:
        end = (c.footer_start - 1) if c.footer_start else len(lines)
        body = lines[1:end]
        while body and not body[-1].strip():
            body.pop()
        first = next((i for i, ln in enumerate(body) if ln.strip()), None)
        if first is not None:
            c.body = body[first:]
            c.body_start = first + 2
    return c
