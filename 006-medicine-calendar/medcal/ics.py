"""Write a plan as an iCalendar (.ics, RFC 5545) file any calendar app can import.

Times are *floating* local times (no time zone): an 08:00 dose rings at 08:00
wherever the phone is, which is what you want for medicine.

Default "combined" mode makes one reminder per moment of the day listing every
medicine due then ("08:00 — Metformin, Amlodipine"), split into date ranges
whenever the set changes (a course ends, a taper step starts). Medicines on
alternate days or weekly get their own repeating events. "separate" mode makes
one repeating event per medicine per dose time.
"""

from __future__ import annotations

import hashlib
from datetime import date, datetime, timedelta, timezone

from .fmt import fmt_amount, fmt_minutes, fmt_qty
from .schedule import Plan

DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


def escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\n").replace("\n", "\\n")


def fold(line: str) -> str:
    """Fold a content line to at most 75 octets per physical line without splitting a UTF-8 character."""
    out, cur, size = [], "", 0
    for ch in line:
        n = len(ch.encode("utf-8"))
        limit = 75 if not out else 74  # continuation lines start with a space
        if size + n > limit:
            out.append(cur)
            cur, size = "", 0
        cur += ch
        size += n
    out.append(cur)
    return "\r\n ".join(out)


def _local(dt: datetime) -> str:
    return dt.strftime("%Y%m%dT%H%M%S")


def _uid(*parts) -> str:
    return hashlib.sha1("|".join(map(str, parts)).encode("utf-8")).hexdigest()[:20] + "@medcal"


def _line_for(plan: Plan, dose) -> str:
    mp = plan.meds[dose.med]
    text = f"{mp.med.name}: {fmt_amount(dose.qty, mp.med.unit)}"
    if mp.med.food:
        text += f", {mp.med.food}"
    if mp.med.note:
        text += f" ({mp.med.note})"
    return text


def _title(plan: Plan, doses) -> str:
    names = []
    for d in doses:
        mp = plan.meds[d.med]
        if mp.med.unit in ("tab", "cap"):
            names.append(mp.med.name + ("" if d.qty == 1 else f" ×{fmt_qty(d.qty)}"))
        else:
            names.append(f"{mp.med.name} {fmt_amount(d.qty, mp.med.unit)}")
    who = f"{plan.settings.patient}: " if plan.settings.patient else ""
    return f"💊 {who}{', '.join(names)}"


def build_events(plan: Plan, mode: str = "combined") -> list:
    if mode not in ("combined", "separate"):
        raise ValueError("mode must be 'combined' or 'separate'")
    events = []

    def daily(mp, w) -> bool:
        return mode == "combined" and w.step.every == 1 and not w.step.weekly

    # combined: group every daily dose by its time of day and walk the days
    by_offset: dict = {}
    for dose in plan.doses:
        mp = plan.meds[dose.med]
        if daily(mp, mp.windows[dose.step]):
            by_offset.setdefault(dose.offset, {}).setdefault(dose.day, []).append(dose)
    for offset in sorted(by_offset):
        days = by_offset[offset]
        run = []
        for d in sorted(days) + [None]:
            content = None if d is None else tuple(sorted((x.med, x.step, x.qty) for x in days[d]))
            if run and (d is None or d != run[-1][0] + timedelta(days=1) or content != run[-1][1]):
                first_day, content0 = run[0]
                doses = sorted(days[first_day], key=lambda x: x.med)
                open_ended = run[-1][0] == plan.horizon_end and all(
                    plan.meds[x.med].windows[x.step].end is None for x in doses
                )
                start = doses[0].at
                until = None if open_ended or len(run) == 1 else start + timedelta(days=len(run) - 1)
                rrule = None if len(run) == 1 and not open_ended else "FREQ=DAILY" + (f";UNTIL={_local(until)}" if until else "")
                events.append({
                    "uid": _uid("c", offset, first_day, content0),
                    "start": start, "rrule": rrule,
                    "summary": _title(plan, doses),
                    "description": "\n".join(_line_for(plan, x) for x in doses),
                    "count": None if open_ended else len(run),
                })
                run = []
            if d is not None:
                run.append((d, content))

    for mp in plan.meds:
        for w in mp.windows:
            if daily(mp, w):
                continue
            for offset, _qty in w.step.doses:
                occ = [x for x in mp.doses if x.step == w.index and x.offset == offset]
                if not occ:
                    continue
                if w.step.weekly:
                    rule = "FREQ=WEEKLY;BYDAY=" + ",".join(DAY_CODES[i] for i in (w.step.weekdays or (w.start.weekday(),)))
                else:
                    rule = "FREQ=DAILY" + (f";INTERVAL={w.step.every}" if w.step.every > 1 else "")
                if w.end is None:
                    rrule = rule
                elif len(occ) > 1:
                    rrule = f"{rule};UNTIL={_local(occ[-1].at)}"
                else:
                    rrule = None
                desc = _line_for(plan, occ[0]) + f"\nSchedule: {w.step.label}"
                events.append({
                    "uid": _uid("s", mp.med.name, w.index, offset, occ[0].at),
                    "start": occ[0].at, "rrule": rrule,
                    "summary": _title(plan, [occ[0]]),
                    "description": desc,
                    "count": None if w.end is None else len(occ),
                })

    for mp in plan.meds:
        if mp.refill_on:
            ro = mp.run_out
            unit = mp.med.unit
            desc = (
                f"The {fmt_amount(mp.med.stock, unit)} in stock run out at the {fmt_minutes(ro.offset)} dose on "
                f"{ro.at:%a %d %b %Y}."
            )
            if mp.shortfall:
                desc += f" Buy at least {fmt_amount(mp.shortfall, unit)} more to finish the course."
            elif mp.per_day:
                desc += f" It uses about {fmt_qty(mp.per_day * 30)} {unit} per 30 days."
            who = f" for {plan.settings.patient}" if plan.settings.patient else ""
            events.append({
                "uid": _uid("r", mp.med.name, mp.refill_on),
                "start": mp.refill_on, "rrule": None, "all_day": True,
                "summary": f"🛒 Refill {mp.med.name}{who}",
                "description": desc, "count": 1,
            })
    events.sort(key=lambda e: (e["start"] if isinstance(e["start"], datetime) else datetime(e["start"].year, e["start"].month, e["start"].day), e["summary"]))
    return events


def to_ics(plan: Plan, mode: str = "combined", now: datetime | None = None, events: list | None = None) -> str:
    s = plan.settings
    events = build_events(plan, mode) if events is None else events
    stamp = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = "Medicines" + (f" — {s.patient}" if s.patient else "")
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//daily-builds//medcal 1.0//EN",
        "CALSCALE:GREGORIAN", "METHOD:PUBLISH", f"X-WR-CALNAME:{escape(name)}",
    ]
    sos = [mp.med for mp in plan.meds if mp.med.as_needed]
    if sos:
        lines.append("X-WR-CALDESC:" + escape("As needed (no reminders): " + "; ".join(
            m.name + (f" ({m.note})" if m.note else "") for m in sos)))
    for e in events:
        lines += ["BEGIN:VEVENT", f"UID:{e['uid']}", f"DTSTAMP:{stamp}"]
        if e.get("all_day"):
            d: date = e["start"]
            lines += [f"DTSTART;VALUE=DATE:{d:%Y%m%d}", f"DTEND;VALUE=DATE:{d + timedelta(days=1):%Y%m%d}"]
            alarms = ["PT9H"]
        else:
            st: datetime = e["start"]
            lines += [f"DTSTART:{_local(st)}", f"DTEND:{_local(st + timedelta(minutes=s.event_minutes))}"]
            alarms = ["PT0S" if m == 0 else f"-PT{m}M" for m in s.alarms]
        if e["rrule"]:
            lines.append(f"RRULE:{e['rrule']}")
        lines += [
            f"SUMMARY:{escape(e['summary'])}", f"DESCRIPTION:{escape(e['description'])}",
            "CATEGORIES:Medicine", "TRANSP:TRANSPARENT",
        ]
        for trig in alarms:
            lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{escape(e['summary'])}", f"TRIGGER:{trig}", "END:VALARM"]
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(fold(x) for x in lines) + "\r\n"
