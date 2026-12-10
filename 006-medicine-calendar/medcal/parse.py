"""Parse a plain-text prescription into structured medicines.

One medicine per line, fields separated by ``|``::

    Metformin 500mg   | 1-0-1 | after food | 30 days | stock 20
    Pantoprazole 40mg | OD    | before food | 14 days
    Prednisolone 10mg | 2-0-0 for 5 days then 1-0-0 for 5 days then 1/2-0-0 for 5 days
    Vitamin D3 60000 IU | weekly on sunday | 8 weeks
    Paracetamol 650mg | SOS

Lines without ``|`` are settings (``patient: Amma``, ``start: 2026-12-11``,
``night: 21:30`` ...). ``#`` starts a comment. Anything the parser does not
understand is an error with a line number: for medicines, guessing is worse
than refusing.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from fractions import Fraction

from .fmt import parse_qty


class PrescriptionError(ValueError):
    def __init__(self, message: str, line: int | None = None):
        self.line = line
        self.message = message
        super().__init__(f"line {line}: {message}" if line else message)


SLOTS = ("morning", "afternoon", "evening", "night", "bedtime")
DEFAULT_TIMES = {"morning": 8 * 60, "afternoon": 14 * 60, "evening": 18 * 60, "night": 21 * 60, "bedtime": 22 * 60}
PATTERN_SLOTS = {3: ("morning", "afternoon", "night"), 4: ("morning", "afternoon", "evening", "night")}
WEEKDAYS = {
    "mon": 0, "monday": 0, "tue": 1, "tues": 1, "tuesday": 1, "wed": 2, "wednesday": 2,
    "thu": 3, "thur": 3, "thurs": 3, "thursday": 3, "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5, "sun": 6, "sunday": 6,
}
UNITS = {
    "tab": "tab", "tabs": "tab", "tablet": "tab", "tablets": "tab",
    "cap": "cap", "caps": "cap", "capsule": "cap", "capsules": "cap",
    "ml": "ml", "drop": "drop", "drops": "drop", "puff": "puff", "puffs": "puff",
    "unit": "unit", "units": "unit", "sachet": "sachet", "sachets": "sachet",
    "tsp": "tsp", "teaspoon": "tsp", "teaspoons": "tsp",
    "injection": "injection", "injections": "injection",
}

Q = r"(?:\d{0,2}[½¼¾]|\d{1,2}/\d{1,2}|\d{1,3}(?:\.\d+)?)"
UNIT_ALT = "|".join(sorted(UNITS, key=len, reverse=True))
DATE = r"(\d{4}-\d{2}-\d{2})"

STOCK_RE = re.compile(rf"\b(?:stock|have|in hand|left)\s*:?\s*({Q})(?:\s*(?:{UNIT_ALT}))?\b")
FROM_RE = re.compile(rf"\b(?:from|start|starting)\s*:?\s*{DATE}")
FOOD_RE = re.compile(
    r"\b(?:(before|after|with)\s+(food|meals?|breakfast|lunch|dinner|eating|milk)|(empty\s+stomach)|(ac|pc))\b"
)
AMOUNT_RE = re.compile(rf"(?<![\w/.-])({Q})\s*({UNIT_ALT})\b")
SOS_RE = re.compile(r"\b(?:sos|prn|as\s+needed|when\s+needed|if\s+needed)\b")

UNTIL_RE = re.compile(rf"\b(?:until|till|upto|up\s+to)\s+{DATE}")
ONGOING_RE = re.compile(r"\b(?:ongoing|continue|continuous|long[\s-]term|lifelong|indefinitely|till\s+further\s+notice)\b")
DUR_RE = re.compile(r"(?:\bfor\s+|\bx\s*|\b)(\d+)\s*(days?|d|weeks?|wks?|w|months?|mo)\b")
EVERY_H_RE = re.compile(r"\b(?:every\s+(\d+)\s*(?:h|hrs?|hours?)|q(\d+)h)\b")
EVERY_D_RE = re.compile(r"\b(?:(alternate|every\s+other)\s+days?|on\s+alternate\s+days|every\s+(\d+)\s+days)\b")
WEEKLY_RE = re.compile(r"\b(?:weekly|once\s+a\s+week|every\s+week)\b")
WEEKDAY_RE = re.compile(r"\b(" + "|".join(sorted(WEEKDAYS, key=len, reverse=True)) + r")s?\b")
PATTERN_RE = re.compile(rf"(?<![\w/.:-])({Q})-({Q})-({Q})(?:-({Q}))?(?![\w/.:-])")
TIME_RE = re.compile(r"(?<![\w:.-])(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|(?<![\w:.-])(\d{1,2}):(\d{2})(?![\w:])")
DAILY_RE = re.compile(r"\b(?:daily|every\s+day|a\s+day)\b")
FREQ_WORDS = [
    (re.compile(r"\b(?:od|qd|(?:once|1\s+times?)\s+(?:daily|a\s+day))\b"), ("morning",)),
    (re.compile(r"\b(?:bd|bid|(?:twice|two\s+times|2\s+times)\s+(?:daily|a\s+day))\b"), ("morning", "night")),
    (re.compile(r"\b(?:tds|tid|(?:thrice|three\s+times|3\s+times)\s+(?:daily|a\s+day))\b"), ("morning", "afternoon", "night")),
    (re.compile(r"\b(?:qid|qds|(?:four|4)\s+times\s+(?:daily|a\s+day))\b"), ("morning", "afternoon", "evening", "night")),
    (re.compile(r"\b(?:hs|at\s+bedtime|bedtime)\b"), ("bedtime",)),
    (re.compile(r"\b(?:at\s+night|night)\b"), ("night",)),
    (re.compile(r"\b(?:in\s+the\s+morning|morning)\b"), ("morning",)),
    (re.compile(r"\b(?:in\s+the\s+afternoon|afternoon)\b"), ("afternoon",)),
    (re.compile(r"\b(?:in\s+the\s+evening|evening)\b"), ("evening",)),
]
FILLER_RE = re.compile(r"\b(?:for|and|at|on|x|then|times?|a|every|of|the|starting)\b|[,.;:+&]")


@dataclass
class Settings:
    patient: str = ""
    start: date | None = None  # None = today
    times: dict = field(default_factory=lambda: dict(DEFAULT_TIMES))
    before_food: int = 30  # minutes earlier for "before food" / "empty stomach"
    alarms: tuple = (0,)  # minutes before each dose
    refill_days: int = 3  # remind this many days before stock runs out
    horizon_days: int = 90  # how far ongoing medicines are expanded for charts/stock
    event_minutes: int = 15


@dataclass(frozen=True)
class Step:
    doses: tuple  # ((minute_of_day, qty), ...); minute may be >= 1440 (after midnight)
    label: str
    days: int | None = None  # fixed length
    until: date | None = None  # or an end date
    ongoing: bool = False  # or no end
    every: int = 1  # day interval (2 = alternate days)
    weekly: bool = False
    weekdays: tuple = ()  # 0 = Monday; empty + weekly -> weekday of the first day


@dataclass
class Medicine:
    name: str
    line: int
    steps: list = field(default_factory=list)
    food: str = ""
    unit: str = "tab"
    stock: Fraction | None = None
    start: date | None = None
    note: str = ""
    as_needed: bool = False


@dataclass
class Prescription:
    settings: Settings
    medicines: list


def parse_date(text: str, line: int | None) -> date:
    try:
        return date.fromisoformat(text.strip())
    except ValueError:
        raise PrescriptionError(f"'{text.strip()}' is not a date (use YYYY-MM-DD)", line) from None


def parse_time(text: str, line: int | None) -> int:
    m = re.fullmatch(r"\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*", text.lower())
    if not m or (m[2] is None and m[3] is None):
        raise PrescriptionError(f"'{text.strip()}' is not a time (use 08:00, 21:30 or 9pm)", line)
    return _clock(int(m[1]), int(m[2] or 0), m[3], line)


def _clock(h: int, mi: int, ampm: str | None, line: int | None) -> int:
    if ampm:
        if not 1 <= h <= 12:
            raise PrescriptionError(f"{h}{ampm} is not a valid time", line)
        h = h % 12 + (12 if ampm == "pm" else 0)
    if h > 23 or mi > 59:
        raise PrescriptionError(f"{h:02d}:{mi:02d} is not a valid time", line)
    return h * 60 + mi


def _int(text: str, line: int, lo: int, hi: int, what: str) -> int:
    m = re.fullmatch(r"\s*(\d+)\s*(?:min(?:utes?)?|days?|d)?\s*", text.lower())
    if not m or not lo <= int(m[1]) <= hi:
        raise PrescriptionError(f"{what} must be a whole number from {lo} to {hi}, got '{text.strip()}'", line)
    return int(m[1])


def apply_setting(s: Settings, key: str, value: str, line: int) -> None:
    key = re.sub(r"\s+", " ", key.strip().lower())
    value = value.strip()
    if key in ("patient", "name", "for"):
        s.patient = value
    elif key in ("start", "start date", "starting"):
        s.start = None if value.lower() in ("", "today") else parse_date(value, line)
    elif key in SLOTS:
        s.times[key] = parse_time(value, line)
    elif key == "times":
        for part in filter(None, (p.strip() for p in value.split(","))):
            m = re.fullmatch(r"(\w+)\s*[=:]?\s*(.+)", part)
            if not m or m[1].lower() not in SLOTS:
                raise PrescriptionError(f"'{part}': use slot=time with slots {', '.join(SLOTS)}", line)
            s.times[m[1].lower()] = parse_time(m[2], line)
    elif key in ("before food", "before food minutes"):
        s.before_food = _int(value, line, 0, 180, "before food")
    elif key in ("alarm", "alarms", "remind", "reminder", "reminders"):
        if value.lower() in ("none", "off", "no"):
            s.alarms = ()
        else:
            s.alarms = tuple(sorted({_int(v, line, 0, 720, "alarm") for v in value.split(",") if v.strip()}))
    elif key in ("refill", "refill warning", "refill days"):
        s.refill_days = _int(value, line, 0, 60, "refill warning")
    elif key == "horizon":
        s.horizon_days = _int(value, line, 7, 730, "horizon")
    elif key in ("event length", "event minutes", "duration"):
        s.event_minutes = _int(value, line, 1, 240, "event length")
    else:
        raise PrescriptionError(
            f"unknown setting '{key}' (known: patient, start, times, morning/afternoon/evening/night/bedtime, "
            "before food, alarms, refill, horizon, event length). Medicine lines need '|' between fields",
            line,
        )


def parse(text: str) -> Prescription:
    settings = Settings()
    med_lines = []
    for no, raw in enumerate(text.lstrip("﻿").splitlines(), 1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        if "|" in line:
            med_lines.append((no, line))
            continue
        m = re.fullmatch(r"([A-Za-z][A-Za-z ]*?)\s*:\s*(.*)", line)
        if not m:
            raise PrescriptionError(
                "expected 'Medicine | dose | duration' (fields separated by |) or a 'setting: value' line", no
            )
        apply_setting(settings, m[1], m[2], no)
    if not med_lines:
        raise PrescriptionError("no medicines found; add a line like 'Metformin 500mg | 1-0-1 | after food | 30 days'")
    meds = [parse_medicine(line, no, settings) for no, line in med_lines]
    seen = {}
    for med in meds:
        key = med.name.lower()
        if key in seen:
            raise PrescriptionError(f"'{med.name}' is listed twice (also on line {seen[key]}); use 'then' for dose changes", med.line)
        seen[key] = med.line
    return Prescription(settings, meds)


def _take(s: str, regex: re.Pattern):
    m = regex.search(s)
    if not m:
        return s, None
    return s[: m.start()] + " " + s[m.end():], m


def parse_medicine(line: str, no: int, settings: Settings) -> Medicine:
    parts = [p.strip() for p in line.split("|")]
    name = re.sub(r"\s+", " ", parts[0])
    if not name:
        raise PrescriptionError("the medicine name (before the first |) is empty", no)
    med = Medicine(name=name, line=no)
    rest = []
    for f in parts[1:]:
        if re.match(r"(?i)note\b", f):
            med.note = re.sub(r"(?i)^note\s*:?\s*", "", f)
        elif f:
            rest.append(f.lower())
    s = " " + " , ".join(rest) + " "

    s, m = _take(s, STOCK_RE)
    if m:
        med.stock = parse_qty(m[1])
    s, m = _take(s, FROM_RE)
    if m:
        med.start = parse_date(m[1], no)
    s, m = _take(s, FOOD_RE)
    if m:
        if m[3]:
            med.food = "empty stomach"
        elif m[4]:
            med.food = "before food" if m[4] == "ac" else "after food"
        else:
            med.food = f"{m[1]} {'food' if m[2] in ('meals', 'meal', 'eating') else m[2]}"
    amount = Fraction(1)
    s, m = _take(s, AMOUNT_RE)
    if m:
        amount = parse_qty(m[1])
        med.unit = UNITS[m[2]]
        if amount <= 0:
            raise PrescriptionError("the amount per dose must be more than 0", no)
    s, m = _take(s, SOS_RE)
    if m:
        med.as_needed = True
        leftover = ", ".join(p.strip() for p in s.split(" , ") if p.strip(" ,"))
        if leftover:
            med.note = "; ".join(filter(None, [med.note, re.sub(r"\s+", " ", leftover)]))
        return med

    pieces = [p for p in re.split(r"\bthen\b", s)]
    if any(not FILLER_RE.sub(" ", p).strip() for p in pieces):
        if len(pieces) == 1:
            raise PrescriptionError(f"'{name}': say when to take it, e.g. '1-0-1 | 5 days', 'BD | 7 days' or 'SOS'", no)
        raise PrescriptionError("an empty step around 'then'", no)
    shift = settings.before_food if med.food.startswith("before") or med.food == "empty stomach" else 0
    for i, piece in enumerate(pieces):
        step = parse_step(piece, no, settings, amount, shift)
        if (step.ongoing or step.until) and i < len(pieces) - 1:
            raise PrescriptionError("only the last step can be 'ongoing' or end on a date; give earlier steps a length", no)
        med.steps.append(step)
    return med


def parse_step(text: str, no: int, settings: Settings, amount: Fraction, shift: int) -> Step:
    s = " " + text + " "
    days = until = None
    ongoing = False
    s, every_h = _take(s, EVERY_H_RE)
    s, every_d = _take(s, EVERY_D_RE)
    s, m = _take(s, UNTIL_RE)
    if m:
        until = parse_date(m[1], no)
    else:
        s, m = _take(s, ONGOING_RE)
        if m:
            ongoing = True
        else:
            s, m = _take(s, DUR_RE)
            if m:
                n, unit = int(m[1]), m[2]
                days = n * (30 if unit.startswith("mo") else 7 if unit.startswith("w") else 1)
                if not 1 <= days <= 3650:
                    raise PrescriptionError(f"a duration of {days} days is out of range", no)
    s, weekly = _take(s, WEEKLY_RE)
    weekdays = []
    while True:
        s, m = _take(s, WEEKDAY_RE)
        if not m:
            break
        weekdays.append(WEEKDAYS[m[1]])
    s, pattern = _take(s, PATTERN_RE)
    freq = None
    for regex, slots in FREQ_WORDS:
        s, m = _take(s, regex)
        if m:
            if freq:
                raise PrescriptionError(f"two timings given ('{freq[0]}' and '{m[0].strip()}'); give it one way", no)
            freq = (m[0].strip(), slots)
    times = []
    while True:
        s, m = _take(s, TIME_RE)
        if not m:
            break
        times.append(_clock(int(m[1]), int(m[2] or 0), m[3], no) if m[1] else _clock(int(m[4]), int(m[5]), None, no))
    s, daily = _take(s, DAILY_RE)
    leftover = re.sub(r"\s+", " ", FILLER_RE.sub(" ", s)).strip()
    if leftover:
        raise PrescriptionError(f"did not understand '{leftover}'", no)
    if days is None and until is None and not ongoing:
        raise PrescriptionError("how long? add e.g. '5 days', '8 weeks', 'until 2027-01-31' or 'ongoing'", no)

    sources = [bool(pattern), bool(freq), bool(every_h), bool(times) and not every_h]
    if sum(sources) > 1:
        raise PrescriptionError("give the timing one way: a pattern like 1-0-1, a word like BD, 'every 6 hours' or times like 08:00", no)
    if every_d and (weekly or weekdays):
        raise PrescriptionError("choose either alternate/every-N days or weekly, not both", no)

    every = 1
    if every_d:
        every = 2 if every_d[1] or "alternate" in every_d[0] else int(every_d[2])
        if not 2 <= every <= 60:
            raise PrescriptionError("'every N days' needs N from 2 to 60", no)

    t = settings.times
    if pattern:
        qs = [g for g in pattern.groups() if g is not None]
        slots = PATTERN_SLOTS[len(qs)]
        doses = [(t[slot] - shift, parse_qty(q) * amount) for slot, q in zip(slots, qs) if parse_qty(q) > 0]
        if not doses:
            raise PrescriptionError(f"pattern {pattern[0].strip()} has no doses", no)
        label = pattern[0].strip()
    elif freq:
        doses = [(t[slot] - shift, amount) for slot in freq[1]]
        label = freq[0].upper() if len(freq[0]) <= 3 else freq[0]
    elif every_h:
        n = int(every_h[1] or every_h[2])
        if n not in (1, 2, 3, 4, 6, 8, 12, 24):
            raise PrescriptionError(f"every {n} hours does not repeat at the same clock times each day; list the times instead", no)
        if len(times) > 1:
            raise PrescriptionError("'every N hours' takes at most one start time", no)
        first = times[0] if times else t["morning"]
        doses = [(first + k * n * 60, amount) for k in range(24 // n)]
        label = f"every {n} h"
    elif times:
        if len(set(times)) != len(times):
            raise PrescriptionError("the same time is listed twice", no)
        doses = [(m, amount) for m in sorted(times)]
        label = "at " + ", ".join(f"{m // 60:02d}:{m % 60:02d}" for m in sorted(times))
    elif weekly or weekdays or every_d or daily:
        doses = [(t["morning"] - shift, amount)]
        label = "once"
    else:
        raise PrescriptionError("no dose timing: add a pattern like 1-0-1, a word like OD/BD/TDS, or times like 08:00", no)
    if any(m < 0 for m, _ in doses):
        raise PrescriptionError("'before food' moves a dose before midnight; set the slot time later", no)

    if every > 1:
        label += " alternate days" if every == 2 else f" every {every} days"
    if weekly or weekdays:
        names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        label += " weekly" + (" on " + "/".join(names[d] for d in sorted(set(weekdays))) if weekdays else "")
    return Step(
        doses=tuple(doses), label=label, days=days, until=until, ongoing=ongoing,
        every=every, weekly=bool(weekly or weekdays), weekdays=tuple(sorted(set(weekdays))),
    )
