import json
from datetime import date, time, timedelta
from pathlib import Path

import pytest

from revplan import SyllabusError, build_plan, parse
from revplan.cli import main
from revplan.ics import fold, to_ics
from revplan.parse import parse_date, parse_duration
from revplan.report import agenda, summary, to_csv
from revplan.schedule import MIN_CHUNK, interval
from revplan.web import run

SAMPLE = (Path(__file__).parent.parent / "samples" / "endsem.txt").read_text(encoding="utf-8")
TODAY = date(2026, 12, 13)


@pytest.fixture(scope="module")
def plan():
    return build_plan(parse(SAMPLE, TODAY), TODAY)


# ---------- parsing ----------

@pytest.mark.parametrize("text,minutes", [("2h", 120), ("1.5h", 90), ("90m", 90), ("45 min", 45),
                                          ("1h30m", 90), ("1 hr 15 mins", 75), ("2 hours", 120)])
def test_durations(text, minutes):
    assert parse_duration(text) == minutes


@pytest.mark.parametrize("bad", ["", "abc", "0h", "2 days", "50h"])
def test_bad_durations(bad):
    with pytest.raises(SyllabusError):
        parse_duration(bad)


@pytest.mark.parametrize("text,expected", [("2027-01-05", date(2027, 1, 5)), ("05/01/2027", date(2027, 1, 5)),
                                           ("5 Jan 2027", date(2027, 1, 5)), ("January 5th, 2027", date(2027, 1, 5)),
                                           ("today", TODAY)])
def test_dates(text, expected):
    assert parse_date(text, TODAY) == expected


def test_impossible_date_is_an_error():
    with pytest.raises(SyllabusError, match="not a real date"):
        parse_date("31/02/2027")


def test_sample_settings(plan):
    st = plan.syllabus.settings
    assert st.start == date(2026, 12, 14)
    assert st.hours == [3, 3, 3, 3, 3, 5, 5]
    assert st.times[0] == time(17, 30) and st.times[6] == time(10, 0)
    assert st.off == {date(2026, 12, 25)}
    assert len(plan.syllabus.topics) == 22
    assert plan.syllabus.topics[7].learned == date(2026, 12, 8)


def test_wraparound_weekday_range_and_missing_days():
    syl = parse("hours: sat-mon 6, tue-fri 2\nexam X: 2027-01-10\nX | a | 1h", TODAY)
    assert syl.settings.hours == [6, 2, 2, 2, 2, 6, 6]
    with pytest.raises(SyllabusError, match="sun"):
        parse("hours: mon-sat 2\nexam X: 2027-01-10\nX | a | 1h", TODAY)


def test_comment_needs_space_so_csharp_survives():
    syl = parse("exam Prog: 2027-01-10\nProg | C# basics | 1h   # comment here", TODAY)
    assert syl.topics[0].name == "C# basics"


def test_subject_matching_is_case_insensitive_and_uses_exam_spelling():
    syl = parse("exam Data Structures: 2027-01-10\ndata structures | Trees | 1h", TODAY)
    assert syl.topics[0].subject == "Data Structures"


@pytest.mark.parametrize("text,line,msg", [
    ("exam A: 2027-01-10\nB | t | 1h", 2, "no exam date for 'B'"),
    ("exam A: 2027-01-10\nA | t | 1h\nA | T | 2h", 3, "listed twice"),
    ("exam A: 2027-01-10\nA | t | 1h | tricky", 2, "tricky"),
    ("exam A: 2027-01-10\nfoo: 3\nA | t | 1h", 2, "unknown setting"),
    ("exam A: 2027-01-10\nhours: 20\nA | t | 1h", 2, "not realistic"),
    ("exam A: 2027-01-10\nintervals: 3, 1\nA | t | 1h", 2, "increasing"),
    ("exam A: 2027-01-10\nA | t", 2, "Subject | Topic"),
])
def test_errors_carry_line_numbers(text, line, msg):
    with pytest.raises(SyllabusError, match=msg) as exc:
        parse(text, TODAY)
    assert exc.value.line == line


def test_exam_not_after_start_is_an_error():
    with pytest.raises(SyllabusError, match="not after the start date"):
        build_plan(parse("start: 2027-01-10\nexam A: 2027-01-10\nA | t | 1h", TODAY), TODAY)


# ---------- scheduling invariants on the sample ----------

def test_days_never_overfilled_and_rest_days_empty(plan):
    for d in plan.days:
        assert d.used <= d.capacity
        if d.day == date(2026, 12, 25):
            assert d.off and not d.sessions


def test_exam_days_get_half_capacity(plan):
    jan4 = next(d for d in plan.days if d.day == date(2027, 1, 4))
    assert jan4.exams == ["Data Structures"] and jan4.capacity == 90


def test_nothing_for_a_subject_on_or_after_its_exam(plan):
    for s in plan.sessions():
        assert s.day < plan.subjects[s.subject].exam


def test_every_topic_fully_learned_exactly_once(plan):
    learned = {}
    for s in plan.sessions():
        if s.kind == "learn":
            learned[(s.subject, s.topic)] = learned.get((s.subject, s.topic), 0) + s.minutes
    for t in plan.syllabus.topics:
        assert learned.get((t.subject, t.name), 0) == (0 if t.learned else t.minutes)
    assert all(not p.uncovered for p in plan.subjects.values())


def test_no_new_topics_inside_the_buffer_and_no_crumbs(plan):
    for s in plan.sessions():
        if s.kind == "learn":
            assert s.day <= plan.subjects[s.subject].last_learn
            topic = next(t for t in plan.syllabus.topics if t.name == s.topic)
            assert s.minutes >= min(MIN_CHUNK, topic.minutes)
            assert s.minutes <= plan.syllabus.settings.session + MIN_CHUNK


def test_parts_are_numbered_in_order(plan):
    parts = {}
    for s in plan.sessions():
        if s.kind == "learn":
            parts.setdefault(s.topic, []).append((s.part, s.parts))
    for seq in parts.values():
        n = len(seq)
        assert seq == [(i, n) for i in range(1, n + 1)]


def test_reviews_follow_growing_spaced_intervals(plan):
    st = plan.syllabus.settings
    for tp in plan.topics:
        if not tp.reviews:
            continue
        prev = max(tp.learned_on, plan.start - timedelta(days=999))
        for k, r in enumerate(tp.reviews):
            assert (r - prev).days >= interval(st.intervals, k, tp.topic.difficulty) or (tp.topic.learned and k == 0)
            assert tp.topic.learned or r > tp.learned_on
            prev = r


def test_hard_topics_are_reviewed_sooner_than_easy():
    assert interval([1, 3, 7, 14, 30], 2, "hard") < interval([1, 3, 7, 14, 30], 2, "medium") < interval([1, 3, 7, 14, 30], 2, "easy")


def test_every_subject_gets_an_exam_eve_recap(plan):
    for p in plan.subjects.values():
        recaps = [s for s in plan.sessions() if s.kind == "recap" and s.subject == p.name]
        assert [s.day for s in recaps] == [p.exam - timedelta(days=1)]


def test_prelearned_topic_gets_reviews_but_no_learning(plan):
    tp = next(tp for tp in plan.topics if tp.topic.name == "Propositional logic")
    assert tp.learned_on == date(2026, 12, 8)
    assert tp.reviews[0] == plan.start  # first review was already due: do it on day one
    assert len(tp.reviews) >= 3


def test_sittings_do_not_overlap_and_respect_gaps(plan):
    gap = timedelta(minutes=plan.syllabus.settings.gap)
    for d in plan.days:
        for a, b in zip(d.sessions, d.sessions[1:]):
            assert b.start == a.end + gap
        if d.sessions:
            assert d.sessions[0].start.time() == plan.syllabus.settings.times[d.day.weekday()]


def test_practice_only_after_all_topics_learned(plan):
    for s in plan.sessions():
        if s.kind == "practice":
            p = plan.subjects[s.subject]
            assert p.finished <= s.day < p.exam - timedelta(days=1) or s.day == p.exam - timedelta(days=1)


# ---------- harder situations ----------

def test_tight_early_exam_switches_to_deadline_order():
    text = """start: 2027-01-01
hours: 2.5
buffer: 0
exam Early: 2027-01-06
exam Late: 2027-01-30
""" + "\n".join(f"Early | e{i} | 1.5h" for i in range(5)) + "\n" + "\n".join(f"Late | l{i} | 1.5h" for i in range(5))
    plan = build_plan(parse(text, TODAY), TODAY)
    assert not plan.subjects["Early"].uncovered
    assert not plan.subjects["Late"].uncovered
    first_days = [s.subject for s in plan.sessions() if s.kind == "learn" and s.day < date(2027, 1, 4)]
    assert set(first_days) == {"Early"}


def test_impossible_load_is_reported_with_advice():
    text = "start: 2027-01-01\nhours: 1\nexam A: 2027-01-04\n" + "\n".join(f"A | t{i} | 2h" for i in range(4))
    plan = build_plan(parse(text, TODAY), TODAY)
    p = plan.subjects["A"]
    assert p.status == "short" and p.uncovered and p.uncovered_minutes > 0
    assert any("don't fit" in w and "a day" in w for w in plan.warnings)


def test_squeezed_into_buffer_rather_than_dropped():
    text = "start: 2027-01-01\nhours: 2\nbuffer: 3\nexam A: 2027-01-07\n" + "\n".join(f"A | t{i} | 1.5h" for i in range(5))
    plan = build_plan(parse(text, TODAY), TODAY)
    p = plan.subjects["A"]
    assert not p.uncovered and p.squeezed >= 1 and p.status == "squeezed"


def test_late_night_warning():
    text = "start: 2027-01-01\nhours: 6\ntime: 21:00\nexam A: 2027-01-20\n" + "\n".join(f"A | t{i} | 3h" for i in range(8))
    plan = build_plan(parse(text, TODAY), TODAY)
    assert any("past midnight" in w for w in plan.warnings)


# ---------- outputs ----------

def test_ics_is_well_formed(plan):
    ics = to_ics(plan)
    assert ics.startswith("BEGIN:VCALENDAR\r\n") and ics.endswith("END:VCALENDAR\r\n")
    assert all(len(line.encode()) <= 75 for line in ics.split("\r\n"))
    events = ics.count("BEGIN:VEVENT")
    assert events == len(list(plan.sessions())) + len(plan.subjects)
    uids = [l for l in ics.split("\r\n") if l.startswith("UID:")]
    assert len(uids) == len(set(uids)) == events
    assert "Arrays & linked lists" in ics and "Graphs: BFS\\, DFS" in ics.replace("\r\n ", "")


def test_fold_never_splits_utf8():
    line = "SUMMARY:" + "📖" * 40
    folded = fold(line)
    assert folded.replace("\r\n ", "") == line
    assert all(len(p.encode()) <= 75 for p in folded.split("\r\n"))


def test_csv_has_a_row_per_sitting(plan):
    rows = to_csv(plan).strip().split("\n")
    assert rows[0].startswith("date,start,end,minutes,kind")
    assert len(rows) - 1 == len(list(plan.sessions()))


def test_text_reports(plan):
    s = summary(plan)
    assert "Data Structures" in s and "exam Mon 04 Jan" in s
    a = agenda(plan, 2)
    assert a.splitlines()[0].startswith("Mon 14 Dec")
    assert "Tue 15 Dec" in a and "Wed 16 Dec" not in a


def test_web_entry_point():
    out = json.loads(run(SAMPLE, "2026-12-13"))
    assert len(out["subjects"]) == 4 and out["ics"].startswith("BEGIN:VCALENDAR")
    assert out["days"][0]["date"] == "2026-12-14"
    err = json.loads(run("exam A: 2027-01-10\nA | t | ten hours", "2026-12-13"))
    assert err["line"] == 2 and "duration" in err["error"]


def test_cli(tmp_path, capsys):
    f = tmp_path / "s.txt"
    f.write_text(SAMPLE, encoding="utf-8")
    ics, csv = tmp_path / "p.ics", tmp_path / "p.csv"
    assert main([str(f), "--today", "2026-12-13", "--ics", str(ics), "--csv", str(csv), "--days", "1"]) == 0
    assert ics.read_text(encoding="utf-8").count("BEGIN:VEVENT") > 100
    assert "Mon 14 Dec" in capsys.readouterr().out
    f.write_text("start: 2027-01-01\nhours: 1\nexam A: 2027-01-03\nA | a | 3h\nA | b | 3h", encoding="utf-8")
    assert main([str(f)]) == 3  # some topics don't fit
    f.write_text("nonsense line", encoding="utf-8")
    assert main([str(f)]) == 1
    assert "line 1" in capsys.readouterr().err
