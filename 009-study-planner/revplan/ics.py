"""Write a plan as an iCalendar (.ics, RFC 5545) file for Google/Apple/Outlook calendars.

Every sitting becomes a timed event in floating local time (no time zone), and
every exam becomes an all-day event. UIDs are derived from what the sitting is,
not when it is, so re-importing a re-planned file updates events in apps that
honour UIDs.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from .schedule import Plan

ICONS = {"learn": "📖", "review": "🔁", "recap": "🎯", "practice": "✍️"}


def escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line: str) -> str:
    """Fold to at most 75 octets per physical line without splitting a UTF-8 character."""
    out, cur, size = [], "", 0
    for ch in line:
        n = len(ch.encode("utf-8"))
        if size + n > (75 if not out else 74):
            out.append(cur)
            cur, size = "", 0
        cur += ch
        size += n
    out.append(cur)
    return "\r\n ".join(out)


def _uid(*parts) -> str:
    return hashlib.sha1("|".join(map(str, parts)).encode("utf-8")).hexdigest()[:20] + "@revplan"


def to_ics(plan: Plan, alarm: int = 10, stamp: datetime | None = None) -> str:
    stamp = (stamp or datetime.now(timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//daily-builds//revplan 1.0//EN",
             "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Study plan"]
    for name, exam in plan.syllabus.exams.items():
        if name not in plan.subjects:
            continue
        lines += ["BEGIN:VEVENT", f"UID:{_uid('exam', name)}", f"DTSTAMP:{stamp}",
                  f"DTSTART;VALUE=DATE:{exam:%Y%m%d}", f"DTEND;VALUE=DATE:{exam + timedelta(days=1):%Y%m%d}",
                  f"SUMMARY:{escape('📝 Exam: ' + name)}", "TRANSP:TRANSPARENT", "END:VEVENT"]
    counter: dict[tuple, int] = {}
    for s in plan.sessions():
        key = (s.kind, s.subject, s.topic, s.review_no)
        counter[key] = counter.get(key, 0) + 1
        summary = f"{ICONS[s.kind]} {s.label()}" + (f" · {s.subject}" if s.topic else "")
        desc = _describe(plan, s)
        lines += ["BEGIN:VEVENT", f"UID:{_uid(*key, counter[key])}", f"DTSTAMP:{stamp}",
                  f"DTSTART:{s.start:%Y%m%dT%H%M%S}", f"DTEND:{s.end:%Y%m%dT%H%M%S}",
                  f"SUMMARY:{escape(summary)}", f"DESCRIPTION:{escape(desc)}", f"CATEGORIES:{escape(s.subject)}"]
        if alarm:
            lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{escape(summary)}",
                      f"TRIGGER:-PT{alarm}M", "END:VALARM"]
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "".join(fold(x) + "\r\n" for x in lines)


def _describe(plan: Plan, s) -> str:
    exam = plan.subjects[s.subject].exam
    left = (exam - s.day).days
    tail = f"{s.subject} exam on {exam:%a %d %b} ({left} day{'s' if left != 1 else ''} to go)."
    if s.kind == "recap":
        names = [tp.topic.name for tp in plan.topics if tp.topic.subject == s.subject]
        return f"Skim notes and formula sheets for: {', '.join(names)}.\n{tail}"
    if s.kind == "practice":
        return f"Timed, closed book: a past paper or mixed questions from every topic, then mark it and note weak spots.\n{tail}"
    if s.kind == "review":
        late = f" (rolled over {s.late} day{'s' if s.late != 1 else ''})" if s.late else ""
        return f"Recall first, then check notes. Spaced review #{s.review_no}{late}.\n{tail}"
    return f"First pass: read, work examples, write a one-page summary for later reviews.\n{tail}"
