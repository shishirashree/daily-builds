"""Human-readable and machine-readable views of a Plan."""

from __future__ import annotations

import csv
import io
from datetime import date

from .schedule import Plan, fmt

MARK = {"learn": "learn   ", "review": "review  ", "recap": "recap   ", "practice": "practice"}
WHAT = {"recap": "all topics", "practice": "past paper / mixed questions"}


def summary(plan: Plan) -> str:
    out = [f"Study plan from {plan.start:%a %d %b %Y} to {plan.days[-1].day:%a %d %b %Y}" if plan.days else "Study plan"]
    out.append("=" * len(out[0]))
    out.append(f"Study time available {fmt(plan.available)}, planned {fmt(plan.planned)} "
               f"({_pct(plan.planned, plan.available)} used).")
    out.append("")
    width = max(len(s) for s in plan.subjects)
    for p in sorted(plan.subjects.values(), key=lambda p: p.exam):
        done = f"all topics learned by {p.finished:%a %d %b}" if p.finished and not p.uncovered else (
            f"{len(p.uncovered)} topic(s) NOT covered" if p.uncovered else "everything was learned before the start")
        out.append(f"  {p.name:<{width}}  exam {p.exam:%a %d %b}  [{p.status}]")
        out.append(f"  {'':<{width}}  {p.topics} topics: learn {fmt(p.learn_minutes)}, review {fmt(p.review_minutes)}, "
                   f"practice {fmt(p.practice_minutes)}, recap {fmt(p.recap_minutes)}; {done}")
    if plan.warnings:
        out.append("")
        out.extend(f"! {w}" for w in plan.warnings)
    return "\n".join(out)


def agenda(plan: Plan, days: int | None = None, start: date | None = None) -> str:
    out = []
    shown = [d for d in plan.days if start is None or d.day >= start][:days]
    for d in shown:
        exams = f"  📝 exam: {', '.join(d.exams)}" if d.exams else ""
        head = f"{d.day:%a %d %b}  ({fmt(d.used)} of {fmt(d.capacity)}){exams}" if d.capacity else f"{d.day:%a %d %b}  (rest day){exams}"
        out.append(head)
        for s in d.sessions:
            flags = (f"  [late {s.late}d]" if s.late else "") + ("  [squeezed]" if s.squeezed else "")
            out.append(f"  [ ] {s.start:%H:%M}-{s.end:%H:%M}  {MARK[s.kind]}  {s.subject}: "
                       f"{s.topic or WHAT[s.kind]}{_part(s)}{flags}")
    return "\n".join(out)


def _part(s) -> str:
    if s.kind == "learn" and s.parts > 1:
        return f" ({s.part}/{s.parts})"
    if s.kind == "review":
        return f" (#{s.review_no})"
    return ""


def _pct(a: int, b: int) -> str:
    return f"{round(100 * a / b)}%" if b else "n/a"


def to_csv(plan: Plan) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["date", "start", "end", "minutes", "kind", "subject", "topic", "part", "review_no", "late_days", "squeezed", "exam"])
    for s in plan.sessions():
        w.writerow([s.day.isoformat(), f"{s.start:%H:%M}", f"{s.end:%H:%M}", s.minutes, s.kind, s.subject, s.topic or "",
                    f"{s.part}/{s.parts}" if s.kind == "learn" else "", s.review_no or "", s.late or "",
                    "yes" if s.squeezed else "", plan.subjects[s.subject].exam.isoformat()])
    return buf.getvalue()


def to_data(plan: Plan) -> dict:
    """Plain dict for JSON output and the browser page."""
    return {
        "start": plan.start.isoformat(),
        "end": plan.days[-1].day.isoformat() if plan.days else plan.start.isoformat(),
        "available": plan.available,
        "planned": plan.planned,
        "subjects": [
            {"name": p.name, "exam": p.exam.isoformat(), "last_learn": p.last_learn.isoformat(), "topics": p.topics,
             "learn": p.learn_minutes, "review": p.review_minutes, "recap": p.recap_minutes, "practice": p.practice_minutes,
             "finished": p.finished.isoformat() if p.finished else None, "status": p.status,
             "uncovered": p.uncovered, "uncovered_minutes": p.uncovered_minutes}
            for p in plan.subjects.values()
        ],
        "topics": [
            {"subject": tp.topic.subject, "name": tp.topic.name, "minutes": tp.topic.minutes,
             "difficulty": tp.topic.difficulty, "learned": tp.learned_on.isoformat() if tp.learned_on else None,
             "prelearned": tp.topic.learned is not None, "reviews": [x.isoformat() for x in tp.reviews]}
            for tp in plan.topics
        ],
        "days": [
            {"date": d.day.isoformat(), "capacity": d.capacity, "used": d.used, "exams": d.exams, "off": d.off,
             "sessions": [{"kind": s.kind, "subject": s.subject, "topic": s.topic, "minutes": s.minutes,
                           "start": f"{s.start:%H:%M}", "end": f"{s.end:%H:%M}", "part": s.part, "parts": s.parts,
                           "review_no": s.review_no, "late": s.late, "squeezed": s.squeezed} for s in d.sessions]}
            for d in plan.days
        ],
        "warnings": plan.warnings,
    }
