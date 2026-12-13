# 009 · Exam Study Planner with Spaced Repetition

**▶ Live demo: https://shishirashree.github.io/daily-builds/009-study-planner/** (runs in your browser, nothing is uploaded)

Write your syllabus as plain text (topics, how long each takes, your exam dates and how many hours you can study) and get a day-by-day plan where every topic is:

1. **learned** once, in sittings of at most 90 minutes,
2. **reviewed** at growing gaps (1 → 3 → 7 → 14 → 30 days, shorter for hard topics) until its exam,
3. **practised** with timed past papers when spare time appears close to the exam,
4. **recapped** on the evening before the exam.

Export it as a calendar file (every sitting becomes a phone reminder) or as CSV for a spreadsheet.

## The problem

End-semester and board exams come in a series: four or five papers over two weeks, each with a long syllabus. Most students plan by subject ("finish DS first, then Maths"), which has two problems:

- **Cramming forgets.** Topics read once three weeks earlier are mostly gone by exam day. Spaced repetition (short reviews at growing intervals) is one of the best-tested findings in learning research, but nobody works out by hand when the 3rd review of "Trees & BST" falls, around holidays and four other subjects.
- **The arithmetic is hard.** Will 22 topics fit in the evenings before 4 January, when the weekends are longer, Christmas is off and the review load keeps growing? Students usually find out on the last weekend.

Flashcard apps (Anki etc.) schedule reviews of *cards* but have no idea of exam dates, topic lengths or how many hours you have on a Tuesday.

## How this solves it

`revplan` simulates every day from the start date to the last exam:

1. On an **exam eve**, that subject gets a recap sitting (10 min per topic, 30–180 min).
2. **Reviews** that are due come next, oldest first. A review that doesn't fit rolls to the next day and the following gap is counted from the day it was actually done, like a flashcard app.
3. Remaining time goes to **new topics**. While there is slack, subjects are **interleaved** (one sitting each per round, the most loaded subject first). As soon as a subject's remaining work plus everything due before it gets close to the time left, it switches to **earliest-deadline-first**, the order that meets deadlines whenever they can be met at all. If a topic would otherwise never be learned, reviews may only take half the day.
4. **Spare time** within 10 days of an exam whose topics are all learned becomes past-paper practice (at most 2 h a day and no more than the syllabus itself).

No new topics start in the last `buffer` days before an exam (default 2) unless that is the only way to cover them; those sittings are flagged "squeezed". If the syllabus doesn't fit, the plan says which topics are missing and roughly how much more time a day would cover them.

## Features

- Plain text input: `Subject | Topic | 2h | hard | learned 2026-12-08`
- Durations `2h`, `1.5h`, `90m`, `1h30m`; dates `2027-01-05`, `05/01/2027`, `5 Jan 2027`, `today`
- Different hours and start times per weekday: `hours: mon-fri 3, sat-sun 5`, `time: mon-fri 17:30, sat-sun 10am`
- Holidays (`off:`), exam days count as half days, configurable `buffer`, `session` (longest sitting), `gap` (break) and review `intervals`
- Difficulty scales the review gaps (hard ×0.7, easy ×1.4)
- Topics you already know (`learned <date>`) skip learning and go straight to reviews: re-plan any time you fall behind
- Long topics split into parts `(1/3)`; one-sitting topics are never cut in two unless time is short; no 10-minute crumbs
- Strict parser: every mistake is an error with a line number
- Output: summary + checklist agenda, `.ics` calendar (timed sittings with a reminder, all-day exam events), CSV, JSON
- CLI exit code 3 when some topics don't fit (handy in scripts)
- Pure Python standard library; the web page runs the same package via Pyodide

## Install & run

Needs Python 3.9+. No dependencies.

```bash
cd 009-study-planner
python3 -m revplan samples/endsem.txt --ics plan.ics
```

Then import `plan.ics` into Google Calendar (Settings → Import & export; tip: create a separate "Study" calendar first so you can remove it in one click), Apple Calendar or Outlook.

More options:

```bash
python3 -m revplan samples/endsem.txt --all                  # every day up to the last exam
python3 -m revplan samples/endsem.txt --from 2027-01-03 --days 3
python3 -m revplan samples/endsem.txt --csv plan.csv         # one row per sitting
python3 -m revplan samples/endsem.txt --json                 # whole plan for scripts
python3 -m revplan samples/endsem.txt --alarm 0 --ics p.ics  # no reminders in the calendar
cat syllabus.txt | python3 -m revplan -                      # read from stdin
```

Web version locally, from the repo root:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000/009-study-planner/
```

Tests:

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q
```

After changing the sample or the planner, refresh the plan baked into the page (it shows before Pyodide loads) with `python3 tools/bake_sample.py`.

## Input format

```text
# SAMPLE syllabus (made up)
start: 2026-12-14                       # or 'today' (the default)
hours: mon-fri 3, sat-sun 5             # or just 'hours: 3'; 0 = rest day
off: 2026-12-25                         # comma-separated holidays
time: mon-fri 17:30, sat-sun 10:00      # when each day's study block starts (default 18:00)
buffer: 2                               # days before an exam with no new topics
session: 90                             # longest sitting in minutes (default 90)
gap: 10                                 # break between sittings (default 10)
intervals: 1, 3, 7, 14, 30              # review gaps in days (default)

exam Data Structures: 2027-01-04
exam Discrete Maths: 07/01/2027

Data Structures | Trees & BST          | 3h   | hard
Data Structures | Hashing              | 1.5h
Discrete Maths  | Propositional logic  | 2h   | learned 2026-12-08
```

` #` (space, hash) starts a comment, so `C# basics` is a valid topic name. Subjects match exams case-insensitively.

## Example output

```text
$ python3 -m revplan samples/endsem.txt --from 2027-01-03 --days 2
Study plan from Mon 14 Dec 2026 to Wed 13 Jan 2027
==================================================
Study time available 100h, planned 91h 30m (92% used).

  Data Structures  exam Mon 04 Jan  [on track]
                   7 topics: learn 15h 30m, review 9h, practice 0m, recap 1h 10m; all topics learned by Thu 31 Dec
  Discrete Maths   exam Thu 07 Jan  [on track]
                   5 topics: learn 9h 30m, review 6h 20m, practice 1h 05m, recap 50m; all topics learned by Sat 02 Jan
  ...

Sun 03 Jan  (4h 55m of 5h)
  [ ] 10:00-11:10  recap     Data Structures: all topics
  [ ] 11:20-11:40  review    Discrete Maths: Sets, relations, functions (#3)
  [ ] 11:50-12:35  review    Discrete Maths: Graph theory (#1)
  [ ] 12:45-13:20  review    DBMS: Transactions & concurrency (#1)
  [ ] 13:30-14:05  review    Digital Logic: Combinational circuits (#1)
  [ ] 14:15-15:45  learn     Digital Logic: Flip-flops & counters (2/3)
Mon 04 Jan  (1h 25m of 1h 30m)  📝 exam: Data Structures
  [ ] 17:30-17:50  review    DBMS: Normalisation (1NF-BCNF) (#3)
  [ ] 18:00-18:30  learn     DBMS: Indexing & B+ trees (2/2)
  [ ] 18:40-19:15  learn     Digital Logic: Flip-flops & counters (3/3)
```

The sample produces 109 sittings (56 of them reviews) and a calendar of 113 events. When the syllabus doesn't fit:

```text
$ python3 -m revplan tight.txt
  Maths  exam Tue 05 Jan  [short]
         2 topics: learn 3h, review 0m, practice 0m, recap 30m; 1 topic(s) NOT covered

! Maths: 1 topic(s) (2h) don't fit before the 05 Jan exam: Algebra. Add about 45m a day, start earlier, or mark topics you already know as 'learned <date>'.
```

## Design notes

- **Simulation, not a formula.** Reviews depend on when learning actually finished and on whether earlier reviews slipped, so the planner walks the calendar day by day and lets every decision feed the next.
- **Interleave while safe, deadline-first when not.** Interleaving subjects helps memory, but pure round-robin misses early exams. The pressure of subject S is (remaining work of S and of every subject whose deadline is not later) ÷ (study time left until S's last learning day × 0.75, the rough share not eaten by reviews). Subjects at ≥ 0.85 go first in deadline order; the rest are interleaved.
- **Review length shrinks** with each repetition (30 % → 20 % → 15 % → 10 % of the learning time, at least 15 min), because recalling a topic gets faster.
- **Floating local times** in the calendar: a 17:30 sitting stays at 17:30 wherever the phone is. UIDs are derived from what a sitting is (subject, topic, kind, review number), so re-importing a re-planned file updates events in apps that honour UIDs instead of duplicating them.
- **Tests check invariants on the sample**, not just snapshots: no day is overfilled, nothing is scheduled for a subject on or after its exam, every topic's sittings add up to exactly its time, review gaps never shrink below the interval, parts are numbered in order, sittings never overlap, and tight / impossible / squeezed cases behave as described.

## Limitations

- Time estimates are yours; the planner trusts them. If "SQL queries: 3h" really takes 6, re-plan with the remaining topics marked `learned`.
- It plans, it doesn't track: there is no "done" button. Re-running with `start: today` and `learned <date>` lines is the way to catch up.
- Topics within a subject are learned in the order you list them (useful for prerequisites), and subjects don't depend on each other.
- One exam per subject; for a mid-term and an end-term of the same subject use two subject names.
- Google Calendar ignores alarms in imported files and uses the calendar's default notifications; Apple Calendar and Outlook use them.

## Ideas to extend this

1. **Progress check-ins**: a small web page with a checkbox per sitting stored in the browser, which re-plans automatically from what was actually done and shows "ahead / behind".
2. **Confidence-based reviews**: after each review, rate recall 1–5 and adapt the next interval (SM-2 / FSRS style) instead of a fixed ladder.
3. **Syllabus import**: paste a university syllabus PDF's unit list and estimate topic times from the number of lecture hours per unit.
