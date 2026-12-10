"""Human-readable output: a course summary and a printable day-by-day dose checklist."""

from __future__ import annotations

from datetime import date

from .fmt import fmt_amount, fmt_minutes, fmt_qty
from .schedule import Plan, day_chart


def med_summary(plan: Plan) -> list:
    """One plain dict per medicine, used by the text report and the web page."""
    rows = []
    for mp in plan.meds:
        m = mp.med
        row = {
            "name": m.name,
            "schedule": "as needed (no reminders)" if m.as_needed else " → ".join(w.step.label for w in mp.windows),
            "food": m.food,
            "note": m.note,
            "unit": m.unit,
            "start": mp.start.isoformat() if mp.start else None,
            "end": mp.end.isoformat() if mp.end else None,
            "ongoing": bool(mp.windows) and mp.windows[-1].end is None,
            "as_needed": m.as_needed,
            "total": fmt_amount(mp.total, m.unit) if mp.total is not None and not m.as_needed else None,
            "per_month": fmt_amount(mp.per_day * 30, m.unit) if mp.per_day and mp.windows[-1].end is None else None,
            "stock": fmt_amount(m.stock, m.unit) if m.stock is not None else None,
            "runs_out": f"{mp.run_out.at:%Y-%m-%d} {fmt_minutes(mp.run_out.offset)}" if mp.run_out else None,
            "refill_on": mp.refill_on.isoformat() if mp.refill_on else None,
            "shortfall": fmt_amount(mp.shortfall, m.unit) if mp.shortfall else None,
            "doses": len(mp.doses) if not (bool(mp.windows) and mp.windows[-1].end is None) else None,
        }
        rows.append(row)
    return rows


def _d(iso: str) -> str:
    return date.fromisoformat(iso).strftime("%a %d %b")


def summary_text(plan: Plan) -> str:
    s = plan.settings
    out = []
    head = "Medicine plan" + (f" for {s.patient}" if s.patient else "") + f", starting {plan.start:%a %d %b %Y}"
    out += [head, "=" * len(head), ""]
    for r in med_summary(plan):
        out.append(f"• {r['name']}")
        detail = r["schedule"] + (f", {r['food']}" if r["food"] else "")
        out.append(f"    {detail}")
        if r["as_needed"]:
            if r["note"]:
                out.append(f"    note: {r['note']}")
            continue
        if r["ongoing"]:
            out.append(f"    from {_d(r['start'])}, ongoing; about {r['per_month']} per 30 days")
        elif r["start"]:
            out.append(f"    {_d(r['start'])} → {_d(r['end'])}: {r['doses']} doses, {r['total']} in all")
        if r["stock"]:
            if r["runs_out"]:
                day, hm = r["runs_out"].split()
                line = f"    stock {r['stock']}: runs out at the {hm} dose on {_d(day)}; refill by {_d(r['refill_on'])}"
                if r["shortfall"]:
                    line += f" (buy {r['shortfall']} more)"
                out.append(line)
            else:
                out.append(f"    stock {r['stock']}: enough" + (" for the whole course" if not r["ongoing"] else " for the next "
                                                               f"{(plan.horizon_end - plan.start).days + 1} days"))
        if r["note"]:
            out.append(f"    note: {r['note']}")
    for w in plan.warnings:
        out.append(f"! {w}")
    return "\n".join(out)


def chart_text(plan: Plan, first: date, ndays: int, markdown: bool = False) -> str:
    out = []
    for d, slots in day_chart(plan, first, ndays):
        out.append(f"## {d:%a %d %b %Y}" if markdown else f"{d:%a %d %b %Y}")
        if not slots:
            out.append("- nothing scheduled" if markdown else "    nothing scheduled")
        for at, doses in slots:
            items = []
            for x in sorted(doses, key=lambda x: x.med):
                m = plan.meds[x.med].med
                items.append(f"{m.name} {fmt_amount(x.qty, m.unit)}" + (f" ({m.food})" if m.food else ""))
            text = f"{at:%H:%M}  " + ", ".join(items)
            out.append(f"- [ ] {text}" if markdown else f"  [ ] {text}")
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def chart_data(plan: Plan, first: date, ndays: int) -> list:
    days = []
    for d, slots in day_chart(plan, first, ndays):
        days.append({
            "date": d.isoformat(),
            "slots": [
                {
                    "time": f"{at:%H:%M}",
                    "items": [
                        {"name": plan.meds[x.med].med.name, "qty": fmt_qty(x.qty), "amount": fmt_amount(x.qty, plan.meds[x.med].med.unit),
                         "food": plan.meds[x.med].med.food}
                        for x in sorted(doses, key=lambda x: x.med)
                    ],
                }
                for at, doses in slots
            ],
        })
    return days
