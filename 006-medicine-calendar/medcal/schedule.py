"""Expand a parsed prescription into dated doses, course totals and refill dates."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from fractions import Fraction

from .parse import Medicine, Prescription, PrescriptionError, Step


@dataclass(frozen=True)
class Dose:
    at: datetime  # when to take it
    day: date  # the schedule day it belongs to (an "every 6 h" dose at 02:00 belongs to the day before)
    offset: int  # minutes after the start of `day`
    med: int  # index into Plan.meds
    step: int  # index into the medicine's steps
    qty: Fraction


@dataclass
class Window:
    step: Step
    index: int
    start: date
    end: date | None  # None = ongoing
    first: date | None = None  # resolved weekday for "weekly" without a day
    days: list = field(default_factory=list)  # matching days inside the horizon


@dataclass
class MedPlan:
    med: Medicine
    index: int
    windows: list
    doses: list
    start: date | None
    end: date | None  # last dose day; None = ongoing
    total: Fraction | None  # whole course; None = ongoing
    per_day: Fraction | None = None  # average daily need of the final step (for ongoing medicines)
    run_out: Dose | None = None  # first dose the stock cannot cover
    refill_on: date | None = None
    shortfall: Fraction | None = None  # how much more to buy to finish a finite course


@dataclass
class Plan:
    settings: object
    start: date
    horizon_end: date
    meds: list
    doses: list
    warnings: list


def _matches(step: Step, start: date, d: date, weekly_day: int) -> bool:
    if step.weekly:
        return d.weekday() in (step.weekdays or (weekly_day,))
    return (d - start).days % step.every == 0


def build_plan(rx: Prescription, start: date | None = None, today: date | None = None) -> Plan:
    s = rx.settings
    plan_start = start or s.start or today or date.today()
    meds_windows = []
    finite_ends = []
    any_ongoing = False
    for med in rx.medicines:
        windows = []
        cur = med.start or plan_start
        for i, step in enumerate(med.steps):
            if step.days is not None:
                end = cur + timedelta(days=step.days - 1)
            elif step.until is not None:
                end = step.until
                if end < cur:
                    raise PrescriptionError(f"'{med.name}' ends on {end} but that step starts on {cur}", med.line)
            else:
                end = None
            windows.append(Window(step=step, index=i, start=cur, end=end))
            if end is None:
                any_ongoing = True
            else:
                finite_ends.append(end)
                cur = end + timedelta(days=1)
        meds_windows.append(windows)

    horizon_end = max(finite_ends, default=plan_start)
    if any_ongoing:
        latest_start = max((w.start for ws in meds_windows for w in ws), default=plan_start)
        horizon_end = max(plan_start + timedelta(days=s.horizon_days - 1), horizon_end + timedelta(days=1), latest_start)

    plans, all_doses, warnings = [], [], []
    for mi, (med, windows) in enumerate(zip(rx.medicines, meds_windows)):
        doses = []
        for w in windows:
            last = min(w.end, horizon_end) if w.end else horizon_end
            d = w.start
            while d <= last:
                if _matches(w.step, w.start, d, w.start.weekday()):
                    w.days.append(d)
                    for offset, qty in w.step.doses:
                        at = datetime(d.year, d.month, d.day) + timedelta(minutes=offset)
                        doses.append(Dose(at=at, day=d, offset=offset, med=mi, step=w.index, qty=qty))
                d += timedelta(days=1)
            if w.end and not w.days:
                warnings.append(f"{med.name}: the step '{w.step.label}' has no dose days between {w.start} and {w.end}")
        doses.sort(key=lambda x: x.at)
        ongoing = bool(windows) and windows[-1].end is None
        mp = MedPlan(
            med=med, index=mi, windows=windows, doses=doses,
            start=doses[0].day if doses else None,
            end=None if ongoing else (doses[-1].day if doses else None),
            total=None if ongoing else sum((x.qty for x in doses), Fraction(0)),
        )
        if windows:
            st = windows[-1].step
            per_cycle = sum((q for _, q in st.doses), Fraction(0))
            if st.weekly:
                mp.per_day = per_cycle * max(1, len(st.weekdays)) / 7
            else:
                mp.per_day = per_cycle / st.every
        if med.stock is not None and not med.as_needed:
            used = Fraction(0)
            for dose in doses:
                if used + dose.qty > med.stock:
                    mp.run_out = dose
                    break
                used += dose.qty
            if mp.run_out:
                mp.refill_on = max(plan_start, mp.run_out.at.date() - timedelta(days=s.refill_days))
            if mp.total is not None and mp.total > med.stock:
                mp.shortfall = mp.total - med.stock
        plans.append(mp)
        all_doses.extend(doses)
    all_doses.sort(key=lambda x: (x.at, x.med))
    return Plan(settings=s, start=plan_start, horizon_end=horizon_end, meds=plans, doses=all_doses, warnings=warnings)


def day_chart(plan: Plan, first: date, ndays: int) -> list:
    """[(date, [(datetime, [Dose, ...]), ...]), ...] for `ndays` calendar days from `first`."""
    last = first + timedelta(days=ndays - 1)
    out = {first + timedelta(days=i): {} for i in range(ndays)}
    for dose in plan.doses:
        d = dose.at.date()
        if first <= d <= last:
            out[d].setdefault(dose.at, []).append(dose)
    return [(d, sorted(slots.items())) for d, slots in out.items()]
