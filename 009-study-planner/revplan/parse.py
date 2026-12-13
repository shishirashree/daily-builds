"""Parse a plain-text syllabus into a Syllabus object.

The format is deliberately close to how students already write a revision list:

    start: 2026-12-14
    hours: mon-fri 3, sat-sun 5
    exam Data Structures: 2027-01-05
    Data Structures | Trees & BST | 3h | hard

The parser is strict: anything it does not understand raises SyllabusError with
the line number, so a typo never silently disappears from the plan.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, time

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DIFFICULTIES = ("easy", "medium", "hard")


class SyllabusError(ValueError):
    def __init__(self, message: str, line: int | None = None):
        self.line = line
        super().__init__(f"line {line}: {message}" if line else message)


@dataclass
class Topic:
    subject: str
    name: str
    minutes: int
    difficulty: str = "medium"
    learned: date | None = None
    line: int = 0


@dataclass
class Settings:
    start: date | None = None          # None = today
    hours: list[float] = field(default_factory=lambda: [3.0] * 7)  # Mon..Sun
    off: set[date] = field(default_factory=set)
    times: list[time] = field(default_factory=lambda: [time(18, 0)] * 7)  # block start, Mon..Sun
    buffer: int = 2                     # days before an exam with no new topics
    session: int = 90                   # longest single sitting, minutes
    gap: int = 10                       # break between sittings, minutes
    intervals: list[int] = field(default_factory=lambda: [1, 3, 7, 14, 30])


@dataclass
class Syllabus:
    settings: Settings
    exams: dict[str, date]              # subject -> exam date (insertion order kept)
    topics: list[Topic]


def parse_date(text: str, today: date | None = None, line: int | None = None) -> date:
    s = text.strip().lower().rstrip(".")
    if s == "today":
        if today is None:
            raise SyllabusError("'today' needs a reference date", line)
        return today
    try:
        m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
        if m:
            return date(int(m[1]), int(m[2]), int(m[3]))
        m = re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", s)  # Indian DD/MM/YYYY
        if m:
            return date(int(m[3]), int(m[2]), int(m[1]))
        m = re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*,? (\d{4})", s)
        if m and m[2] in MONTHS:
            return date(int(m[3]), MONTHS.index(m[2]) + 1, int(m[1]))
        m = re.fullmatch(r"([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})", s)
        if m and m[1] in MONTHS:
            return date(int(m[3]), MONTHS.index(m[1]) + 1, int(m[2]))
    except ValueError as exc:  # e.g. 31/02/2027
        raise SyllabusError(f"'{text.strip()}' is not a real date ({exc})", line) from None
    raise SyllabusError(f"can't read date '{text.strip()}' (use 2027-01-05, 05/01/2027 or 5 Jan 2027)", line)


def parse_duration(text: str, line: int | None = None) -> int:
    """'2h', '1.5h', '90m', '90 min', '1h30m', '1 hr 30 mins' -> minutes."""
    s = text.strip().lower().replace(" ", "")
    m = re.fullmatch(r"(?:(\d+(?:\.\d+)?)(?:h|hr|hrs|hour|hours))?(?:(\d+)(?:m|min|mins|minutes?))?", s)
    if not s or not m or (m[1] is None and m[2] is None):
        raise SyllabusError(f"can't read duration '{text.strip()}' (use 2h, 1.5h, 45m or 1h30m)", line)
    minutes = round(float(m[1] or 0) * 60) + int(m[2] or 0)
    if minutes <= 0:
        raise SyllabusError("a topic needs more than 0 minutes", line)
    if minutes > 40 * 60:
        raise SyllabusError(f"{text.strip()} for one topic is too long; split it into smaller topics", line)
    return minutes


def _parse_time(text: str, line: int) -> time:
    s = text.strip().lower().replace(" ", "")
    m = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?(am|pm)?", s)
    if not m:
        raise SyllabusError(f"can't read time '{text.strip()}' (use 18:00 or 6pm)", line)
    h, mi = int(m[1]), int(m[2] or 0)
    if m[3]:
        if not 1 <= h <= 12:
            raise SyllabusError(f"'{text.strip()}' is not a valid time", line)
        h = h % 12 + (12 if m[3] == "pm" else 0)
    if h > 23 or mi > 59:
        raise SyllabusError(f"'{text.strip()}' is not a valid time", line)
    return time(h, mi)


def _per_weekday(text: str, line: int, value, what: str, example: str) -> list:
    """'3' or 'mon-fri 2, sat 5, sun 4' -> one value per weekday Mon..Sun, each parsed by value()."""
    s = text.strip().lower()
    if not re.match(r"[a-z]{3}", s):
        return [value(s)] * 7
    out = [None] * 7
    for part in s.split(","):
        m = re.fullmatch(r"\s*([a-z]{3})[a-z]*(?:\s*-\s*([a-z]{3})[a-z]*)?\s+(\S+)\s*", part)
        if not m or m[1] not in WEEKDAYS or (m[2] and m[2] not in WEEKDAYS):
            raise SyllabusError(f"can't read {what} '{part.strip()}' (use e.g. '{example}')", line)
        a = WEEKDAYS.index(m[1])
        b = WEEKDAYS.index(m[2]) if m[2] else a
        for d in (range(a, b + 1) if a <= b else [*range(a, 7), *range(0, b + 1)]):
            out[d] = value(m[3])
    missing = [WEEKDAYS[i] for i, v in enumerate(out) if v is None]
    if missing:
        raise SyllabusError(f"{what} don't say anything about {', '.join(missing)}", line)
    return out


def _parse_hours(text: str, line: int) -> list[float]:
    def one(v: str) -> float:
        if not re.fullmatch(r"\d+(\.\d+)?h?", v):
            raise SyllabusError(f"can't read hours '{v}' (use '3' or 'mon-fri 2, sat-sun 5'; '0' for a rest day)", line)
        return _check_hours(float(v.rstrip("h")), line)
    return _per_weekday(text, line, one, "hours", "mon-fri 2, sat-sun 5")


def _check_hours(h: float, line: int) -> float:
    if h > 16:
        raise SyllabusError(f"{h:g} hours of study a day is not realistic; the planner caps at 16", line)
    return h


def _int_setting(value: str, key: str, line: int, lo: int, hi: int) -> int:
    v = value.strip().lower()
    v = re.sub(r"\s*(days?|mins?|minutes|m)$", "", v)
    if not v.isdigit() or not lo <= int(v) <= hi:
        raise SyllabusError(f"{key} must be a whole number from {lo} to {hi}", line)
    return int(v)


def parse(text: str, today: date | None = None) -> Syllabus:
    settings = Settings()
    exams: dict[str, date] = {}
    exam_keys: dict[str, str] = {}  # casefolded -> display name
    topics: list[Topic] = []
    seen: dict[tuple[str, str], int] = {}

    for no, raw in enumerate(text.splitlines(), 1):
        line = re.split(r"(?:^|\s)#", raw, maxsplit=1)[0].strip()  # ' #' starts a comment, so 'C#' survives
        if not line:
            continue
        m = re.fullmatch(r"exam\s+(.+?)\s*:\s*(.+)", line, re.I)
        if m and "|" not in line:
            name = m[1].strip()
            if name.casefold() in exam_keys:
                raise SyllabusError(f"exam date for '{name}' is given twice", no)
            exam_keys[name.casefold()] = name
            exams[name] = parse_date(m[2], today, no)
            continue
        if "|" in line:
            topics.append(_parse_topic(line, no, today))
            key = (topics[-1].subject.casefold(), topics[-1].name.casefold())
            if key in seen:
                raise SyllabusError(f"topic '{topics[-1].name}' is listed twice (first on line {seen[key]})", no)
            seen[key] = no
            continue
        m = re.fullmatch(r"([a-z ]+?)\s*:\s*(.*)", line, re.I)
        if not m:
            raise SyllabusError("expected 'setting: value', 'exam Subject: date' or 'Subject | Topic | 2h'", no)
        key, value = m[1].lower(), m[2]
        if key == "start":
            settings.start = parse_date(value, today, no)
        elif key == "hours":
            settings.hours = _parse_hours(value, no)
        elif key in ("off", "holidays", "off days"):
            settings.off |= {parse_date(v, today, no) for v in value.split(",") if v.strip()}
        elif key in ("time", "start time", "study time"):
            settings.times = _per_weekday(value, no, lambda v: _parse_time(v, no), "times", "mon-fri 18:00, sat-sun 10am")
        elif key == "buffer":
            settings.buffer = _int_setting(value, key, no, 0, 14)
        elif key in ("session", "max session"):
            settings.session = _int_setting(value, key, no, 20, 240)
        elif key in ("gap", "break"):
            settings.gap = _int_setting(value, key, no, 0, 60)
        elif key == "intervals":
            try:
                iv = [int(v) for v in value.replace(" ", "").split(",")]
            except ValueError:
                raise SyllabusError("intervals must be whole days, e.g. 'intervals: 1, 3, 7, 14, 30'", no) from None
            if not iv or any(v < 1 for v in iv) or iv != sorted(iv):
                raise SyllabusError("intervals must be increasing whole days of at least 1", no)
            settings.intervals = iv
        else:
            raise SyllabusError(f"unknown setting '{key}' (known: start, hours, off, time, buffer, session, gap, intervals)", no)

    if not topics:
        raise SyllabusError("no topics found; add lines like 'Physics | Kinematics | 2h'")
    # Match each topic's subject to an exam, case-insensitively, using the exam's spelling.
    for t in topics:
        name = exam_keys.get(t.subject.casefold())
        if name is None:
            raise SyllabusError(f"no exam date for '{t.subject}'; add a line 'exam {t.subject}: 2027-01-20'", t.line)
        t.subject = name
    return Syllabus(settings, exams, topics)


def _parse_topic(line: str, no: int, today: date | None) -> Topic:
    parts = [p.strip() for p in line.split("|")]
    if len(parts) < 3 or not parts[0] or not parts[1]:
        raise SyllabusError("a topic line is 'Subject | Topic | time needed', e.g. 'Physics | Kinematics | 2h'", no)
    topic = Topic(parts[0], parts[1], parse_duration(parts[2], no), line=no)
    for extra in parts[3:]:
        word = extra.lower()
        if word in DIFFICULTIES:
            topic.difficulty = word
        elif word.startswith(("learned", "learnt", "done")):
            rest = re.sub(r"^(learned|learnt|done)\s*(on)?\s*", "", word)
            if not rest:
                raise SyllabusError("say when: 'learned 2026-12-10'", no)
            topic.learned = parse_date(rest, today, no)
        elif word:
            raise SyllabusError(f"don't understand '{extra}' (expected easy/medium/hard or 'learned <date>')", no)
    return topic
