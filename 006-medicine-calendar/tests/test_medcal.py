import json
import re
import sys
from collections import Counter
from datetime import date, datetime, timedelta
from fractions import Fraction
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from medcal import PrescriptionError, build_plan, parse, to_ics  # noqa: E402
from medcal.cli import main  # noqa: E402
from medcal.fmt import fmt_amount, fmt_qty, parse_qty  # noqa: E402
from medcal.ics import build_events, fold  # noqa: E402
from medcal.web import run  # noqa: E402

SAMPLE = (ROOT / "samples" / "amma.txt").read_text(encoding="utf-8")
D0 = date(2026, 12, 11)  # a Friday


def plan_of(text, start=D0):
    return build_plan(parse(text), start=start)


# ---------- independent RRULE expander for the subset medcal writes ----------

def unfold(ics):
    return re.sub(r"\r\n ", "", ics).split("\r\n")


def events_of(ics):
    out, cur = [], None
    for line in unfold(ics):
        if line == "BEGIN:VEVENT":
            cur = {}
        elif line == "END:VEVENT":
            out.append(cur)
            cur = None
        elif cur is not None and ":" in line:
            k, v = line.split(":", 1)
            cur.setdefault(k, v)
    return out


def expand(ev, horizon: datetime):
    """Expand DTSTART + RRULE (DAILY[;INTERVAL] / WEEKLY;BYDAY, optional UNTIL) up to `horizon`."""
    start = datetime.strptime(ev["DTSTART"], "%Y%m%dT%H%M%S")
    if "RRULE" not in ev:
        return [start]
    rule = dict(p.split("=") for p in ev["RRULE"].split(";"))
    until = datetime.strptime(rule["UNTIL"], "%Y%m%dT%H%M%S") if "UNTIL" in rule else horizon
    until = min(until, horizon)
    step = int(rule.get("INTERVAL", 1))
    codes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
    days = {codes.index(c) for c in rule["BYDAY"].split(",")} if "BYDAY" in rule else None
    out, t = [], start
    while t <= until:
        if rule["FREQ"] == "DAILY":
            out.append(t)
            t += timedelta(days=step)
        else:
            if t.weekday() in days:
                out.append(t)
            t += timedelta(days=1)
    return out


def calendar_times(plan, mode):
    ics = to_ics(plan, mode, now=datetime(2026, 12, 10))
    horizon = datetime.combine(plan.horizon_end, datetime.max.time())
    times = Counter()
    for ev in events_of(ics):
        if "DTSTART;VALUE=DATE" in ev:
            continue
        for t in expand(ev, horizon):
            times[t] += 1
    return times


# ---------- parsing ----------

def test_pattern_frequency_words_and_amounts():
    rx = parse("""
A | 1-0-1 | 5 days
B | BD | 5 days
C | 1/2-0-1½ | 2 days
D | 10 ml | TDS | 3 days
E | 1-1-1-1 | 1 day
F | twice a day | 2 days
G | 2 tabs | at 07:15, 9pm | 1 week
""")
    t = {m.name: m.steps[0].doses for m in rx.medicines}
    assert t["A"] == ((480, 1), (1260, 1))
    assert t["B"] == t["A"] == t["F"]
    assert t["C"] == ((480, Fraction(1, 2)), (1260, Fraction(3, 2)))
    assert t["D"] == ((480, 10), (840, 10), (1260, 10))
    assert rx.medicines[3].unit == "ml"
    assert [m for m, _ in t["E"]] == [480, 840, 1080, 1260]
    assert t["G"] == ((435, 2), (1260, 2))
    assert rx.medicines[6].steps[0].days == 7


def test_settings_change_slot_times_and_before_food_shift():
    rx = parse("""
morning: 7am
times: night=22:15
before food: 45
X | 1-0-1 | before food | 2 days
Y | 1-0-1 | after meals | 2 days
""")
    assert rx.medicines[0].steps[0].doses == ((420 - 45, 1), (22 * 60 + 15 - 45, 1))
    assert rx.medicines[1].steps[0].doses == ((420, 1), (22 * 60 + 15, 1))
    assert rx.medicines[1].food == "after food"


def test_durations():
    rx = parse("""
A | OD | 2 weeks
B | OD | x5d
C | OD | 1 month
D | OD | until 2026-12-20
E | OD | ongoing
""")
    s = [m.steps[0] for m in rx.medicines]
    assert (s[0].days, s[1].days, s[2].days) == (14, 5, 30)
    assert s[3].until == date(2026, 12, 20)
    assert s[4].ongoing


def test_taper_steps_run_back_to_back():
    plan = plan_of("Pred 10mg | 2-0-0 for 3 days then 1-0-0 for 2 days then 1/2-0-0 for 2 days")
    mp = plan.meds[0]
    assert [(w.start, w.end) for w in mp.windows] == [
        (D0, D0 + timedelta(2)), (D0 + timedelta(3), D0 + timedelta(4)), (D0 + timedelta(5), D0 + timedelta(6))]
    assert [d.qty for d in mp.doses] == [2, 2, 2, 1, 1, Fraction(1, 2), Fraction(1, 2)]
    assert mp.total == 2 * 3 + 1 * 2 + Fraction(1, 2) * 2


def test_every_n_hours_crosses_midnight():
    plan = plan_of("Amox | every 6 hours starting 06:00 | 2 days")
    ats = [d.at for d in plan.meds[0].doses]
    assert len(ats) == 8
    assert ats[:4] == [datetime(2026, 12, 11, h) for h in (6, 12, 18)] + [datetime(2026, 12, 12, 0)]
    assert ats[-1] == datetime(2026, 12, 13, 0)


def test_alternate_days_and_weekly():
    plan = plan_of("""
A | 1-0-0 | alternate days | 7 days
B | weekly on sunday | 3 weeks
C | on mon and thu | 2 weeks
D | weekly | 3 weeks
""")
    assert [d.day for d in plan.meds[0].doses] == [D0 + timedelta(i) for i in (0, 2, 4, 6)]
    assert [d.day.isoformat() for d in plan.meds[1].doses] == ["2026-12-13", "2026-12-20", "2026-12-27"]
    assert [d.day.weekday() for d in plan.meds[2].doses] == [0, 3, 0, 3]
    assert [d.day for d in plan.meds[3].doses] == [D0, D0 + timedelta(7), D0 + timedelta(14)]  # weekday of start


def test_sos_has_no_doses_and_keeps_note():
    plan = plan_of("Paracetamol 650mg | SOS | max 3 a day\nX | OD | 1 day")
    assert plan.meds[0].med.as_needed and plan.meds[0].doses == []
    assert plan.meds[0].med.note == "max 3 a day"


@pytest.mark.parametrize("text,msg", [
    ("Metformin 500mg | 1-0-1", "how long"),
    ("Metformin | 30 days", "no dose timing"),
    ("Metformin | 1-0-1 | BD | 5 days", "one way"),
    ("Metformin | 1-0-1 | 5 days | twice-ish", "did not understand"),
    ("Metformin | 0-0-0 | 5 days", "no doses"),
    ("Metformin | every 5 hours | 2 days", "same clock times"),
    ("Metformin | OD | ongoing then BD | 5 days", "only the last step"),
    ("Metformin 1-0-1 30 days", "fields separated by |"),
    ("colour: blue\nA | OD | 1 day", "unknown setting"),
    ("start: 11/12/2026\nA | OD | 1 day", "not a date"),
    ("night: 25:00\nA | OD | 1 day", "not a valid time"),
    ("A | OD | 1 day\na | BD | 2 days", "listed twice"),
    ("# only a comment", "no medicines"),
])
def test_errors_are_specific(text, msg):
    with pytest.raises(PrescriptionError) as e:
        parse(text)
    assert msg in str(e.value)


def test_error_reports_line_number():
    with pytest.raises(PrescriptionError) as e:
        parse("patient: Amma\n\nA | OD | 2 days\nB | 1-0-1\n")
    assert e.value.line == 4 and str(e.value).startswith("line 4:")


def test_until_before_start_is_an_error():
    with pytest.raises(PrescriptionError, match="ends on"):
        plan_of("A | OD | until 2026-12-01")


# ---------- stock and refill ----------

def test_stock_run_out_and_refill_date():
    plan = plan_of("refill: 2\nMet | 1-0-1 | 10 days | stock 5")
    mp = plan.meds[0]
    assert mp.total == 20 and mp.shortfall == 15
    assert mp.run_out.at == datetime(2026, 12, 13, 21, 0)  # 6th dose: day 3 evening
    assert mp.refill_on == date(2026, 12, 11)  # clamped to the first day


def test_enough_stock_means_no_refill():
    mp = plan_of("Met | 1-0-1 | 3 days | have 6").meds[0]
    assert mp.run_out is None and mp.refill_on is None and mp.shortfall is None


def test_ongoing_stock_with_half_tablets():
    mp = plan_of("refill: 3\nAml | 1/2-0-0 | ongoing | stock 10").meds[0]
    assert mp.end is None and mp.total is None
    assert mp.run_out.day == D0 + timedelta(20)
    assert mp.refill_on == D0 + timedelta(17)
    assert mp.per_day == Fraction(1, 2)


# ---------- calendar output ----------

@pytest.mark.parametrize("mode", ["combined", "separate"])
def test_calendar_reproduces_every_dose_exactly(mode):
    plan = build_plan(parse(SAMPLE))
    expected = Counter(d.at for d in plan.doses)
    if mode == "separate":
        assert calendar_times(plan, mode) == expected
    else:
        # combined: daily medicines share one event per moment; weekly/alternate-day ones keep their own
        got = calendar_times(plan, mode)
        assert set(got) == set(expected)
        own = Counter(d.at for d in plan.doses if plan.meds[d.med].windows[d.step].step.weekly)
        assert all(got[t] <= 1 + own[t] for t in got)
        assert sum(got.values()) < sum(expected.values())


@pytest.mark.parametrize("text", [
    "A | every 6 hours | 3 days\nB | 1-0-1 | 2 days then 0-0-1 | 2 days",
    "A | 1-0-0 | alternate days | 9 days\nB | OD | ongoing\nC | on tue, fri | until 2027-01-15",
    "A | 2-0-0 for 2 days then 1-0-0 for 2 days then 1/2-0-0 ongoing\nB | at 06:00, 18:00 | 4 days",
])
def test_calendar_invariant_on_mixed_schedules(text):
    plan = plan_of(text)
    assert calendar_times(plan, "separate") == Counter(d.at for d in plan.doses)
    assert set(calendar_times(plan, "combined")) == {d.at for d in plan.doses}


def test_ongoing_events_have_no_end():
    plan = plan_of("A | OD | ongoing\nB | OD | 5 days")
    evs = events_of(to_ics(plan))
    rules = [e.get("RRULE") for e in evs]
    assert "FREQ=DAILY" in rules  # the final, open-ended run
    assert all("UNTIL" in r for r in rules if r and r != "FREQ=DAILY")


def test_combined_splits_when_the_set_changes():
    plan = plan_of("A | OD | 5 days\nB | OD | 2 days")
    evs = sorted(build_events(plan), key=lambda e: e["start"])
    assert [(e["start"].day, e["count"]) for e in evs] == [(11, 2), (13, 3)]
    assert "A, B" in evs[0]["summary"] and "B" not in evs[1]["summary"].split(": ")[-1]


def test_ics_structure_escaping_folding_and_alarms():
    text = "patient: Amma\nalarms: 0, 10\nSyrup, cough; strong | 10 ml | TDS | 2 days | note: shake well\n"
    ics = to_ics(plan_of(text), now=datetime(2026, 12, 10, 3, 0))
    assert ics.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") and ics.endswith("END:VCALENDAR\r\n")
    for raw in ics.split("\r\n"):
        assert len(raw.encode("utf-8")) <= 75
    lines = unfold(ics)
    assert "DTSTAMP:20261210T030000Z" in lines
    assert any(line.startswith("SUMMARY:💊 Amma: Syrup\\, cough\\; strong 10 ml") for line in lines)
    assert "TRIGGER:PT0S" in lines and "TRIGGER:-PT10M" in lines
    assert ics.count("BEGIN:VEVENT") == ics.count("END:VEVENT") == 3
    assert ics.count("BEGIN:VALARM") == 6


def test_fold_never_splits_multibyte_characters():
    line = "SUMMARY:" + "💊" * 40
    folded = fold(line)
    for part in folded.split("\r\n"):
        assert len(part.encode("utf-8")) <= 75
        part.encode("utf-8").decode("utf-8")
    assert folded.replace("\r\n ", "") == line


def test_uids_are_stable_across_runs():
    a = to_ics(build_plan(parse(SAMPLE)), now=datetime(2026, 1, 1))
    b = to_ics(build_plan(parse(SAMPLE)), now=datetime(2026, 6, 1))
    uid = lambda s: [x for x in s.split("\r\n") if x.startswith("UID:")]  # noqa: E731
    assert uid(a) == uid(b) and len(set(uid(a))) == len(uid(a))


def test_refill_event_is_all_day():
    ics = to_ics(plan_of("Met | 1-0-1 | 10 days | stock 5"))
    assert "DTSTART;VALUE=DATE:20261211" in ics and "SUMMARY:🛒 Refill Met" in ics


# ---------- formatting, CLI and web ----------

def test_qty_formatting():
    assert parse_qty("1½") == Fraction(3, 2) and parse_qty("1/4") == Fraction(1, 4)
    assert fmt_qty(Fraction(3, 2)) == "1½" and fmt_qty(Fraction(1, 2)) == "½" and fmt_qty(Fraction(2)) == "2"
    assert fmt_amount(Fraction(2), "tab") == "2 tabs" and fmt_amount(Fraction(1, 2), "tab") == "½ tab"


def test_sample_end_to_end_numbers():
    plan = build_plan(parse(SAMPLE))
    by = {mp.med.name: mp for mp in plan.meds}
    assert by["Metformin 500mg"].total == 60
    assert by["Prednisolone 10mg"].total == 17
    assert by["Vitamin D3 60000 IU"].total == 8
    assert by["Cough syrup"].total == 150
    assert by["Pantoprazole 40mg"].doses[0].at == datetime(2026, 12, 11, 7, 30)
    assert by["Amlodipine 5mg"].refill_on == date(2027, 1, 1)


def test_cli_writes_ics_and_prints_chart(tmp_path, capsys):
    out = tmp_path / "amma.ics"
    assert main([str(ROOT / "samples" / "amma.txt"), "-o", str(out), "--chart", "2", "--markdown"]) == 0
    printed = capsys.readouterr().out
    assert "Medicine plan for Amma" in printed and "- [ ] 07:30  Pantoprazole 40mg 1 tab (before food)" in printed
    assert out.read_bytes().startswith(b"BEGIN:VCALENDAR\r\n")


def test_cli_reports_errors(tmp_path, capsys):
    bad = tmp_path / "bad.txt"
    bad.write_text("A | 1-0-1\n")
    assert main([str(bad)]) == 1
    assert "line 1: how long" in capsys.readouterr().err
    assert main([str(tmp_path / "missing.txt")]) == 2


def test_web_run_ok_and_error():
    out = json.loads(run(SAMPLE, "2030-01-01"))
    assert out["start"] == "2026-12-11"  # the file's start: wins over today
    assert len(out["days"]) == 7 and out["ics"].startswith("BEGIN:VCALENDAR")
    assert out["days"][0]["slots"][0]["time"] == "07:30"
    err = json.loads(run("A | 1-0-1\n", "2026-12-10"))
    assert err["line"] == 1 and "how long" in err["error"]
    assert json.loads(run("A | OD | 2 days", "2026-12-10"))["start"] == "2026-12-10"
