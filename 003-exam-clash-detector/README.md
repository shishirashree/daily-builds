# Exam Timetable Clash Detector

**Live demo:** https://shishirashree.github.io/daily-builds/003-exam-clash-detector/

Check your exam timetable for clashes, cramped days and back-to-back runs, and pick the elective combination that gives you the most breathing room.

## The problem

Every semester, college students pick electives from "baskets" (Professional Elective III, Open Elective II…) weeks before the exam timetable matters. The exam cell then publishes one big sheet for the whole year, and nobody checks it against their own course list until it's too late:

- two of your exams overlap (a real clash, which usually means a re-exam form and a lost grade cycle),
- two exams sit on the same day with a 30-minute gap,
- six exam days in a row with no day to revise.

Spotting this means filtering a 200-row spreadsheet by hand, for every combination of electives you're considering. With 4 options in each of 3 baskets that's 64 combinations, and nobody does that.

## How this solves it

Feed it the timetable CSV. It:

1. **Parses messy real-world sheets**: header aliases (`Paper Code`, `Subject`, `Exam Date`, `From`/`To`, `Room`, `Basket`…), dates as `14/12/2026`, `2026-12-14`, `14 Dec 2026` or `Mon, 14th December 2026`, times as `10:00 AM`, `14:00`, `9.30`, `2 PM`, or a `10:00-13:00` range, end time *or* duration. Bad rows are reported with line numbers; good rows still work.
2. **Checks your courses**: true clashes (with the overlap in minutes), same-day exams and the break between them ("tight" below a minimum you set), runs of consecutive exam days, and the free days you get before each exam.
3. **Plans your electives**: rows with a `basket` are electives; it tries every combination (pick 1, or any number, per basket) and ranks them: clashes first, then tight days, same-day exams, the longest run and exams with no day off before.
4. **Exports a calendar**: an `.ics` file with every exam and a reminder the evening before, for Google Calendar, Outlook or your phone.

## Features

- TypeScript core (`src/`) with no runtime dependencies, compiled to plain ES modules in `lib/`
- The same modules power the CLI and the browser page (no re-implementation)
- Day-first (India/UK) or month-first (US) date reading
- Two papers of the same course (theory + practical) never count as a clash against each other
- Handles month boundaries, leap years and invalid dates such as 31/02
- Runs entirely offline; the timetable never leaves your machine or browser

## Run it

Requires Node 18+.

```bash
cd 003-exam-clash-detector
npm install          # only TypeScript and @types/node, for building and tests
npm test             # compiles src/ to lib/ and runs the tests

# Check a set of courses (exit code 1 if anything clashes, so it works in scripts)
node lib/cli.js samples/endsem-timetable.csv --courses CS601,CS602,CS603,CS604L,HS601,CS613,CS621,OE632

# Rank every elective combination
node lib/cli.js samples/endsem-timetable.csv --plan

# Pick two from one basket, require a 90-minute break, and save the best plan to your calendar
node lib/cli.js samples/endsem-timetable.csv --plan --pick "Open Elective II=2" --min-gap 90 --ics exams.ics
```

`lib/` is committed, so you can skip `npm install` and run the CLI straight away. Or open `index.html` through any static server (`npx serve .`) for the web version.

`samples/endsem-timetable.csv` is a made-up B.Tech semester-6 timetable for trying it out.

## Example output

```
$ node lib/cli.js samples/endsem-timetable.csv --courses CS601,CS602,CS603,CS604L,HS601,CS613,CS621,OE632
8 exams from Mon 14 Dec to Tue 22 Dec (9 days)

  Mon 14 Dec 10:00 AM–1:00 PM   CS601   Compiler Design  (Block A Hall 1)
  Wed 16 Dec 10:00 AM–1:00 PM   CS602   Computer Networks  (Block A Hall 1)  [1 day to prepare]
  Wed 16 Dec 11:30 AM–2:30 PM   CS613   Cryptography and Network Security  (Block B Hall 1)  [no day off before]
  Thu 17 Dec  2:00 PM–5:00 PM   CS621   Deep Learning  (Block C Hall 2)  [no day off before]
  Thu 17 Dec  2:00 PM–4:00 PM   OE632   Personal Financial Planning  (Seminar Hall)  [no day off before]
  Fri 18 Dec 10:00 AM–1:00 PM   CS603   Software Engineering  (Block A Hall 1)  [no day off before]
  Mon 21 Dec 12:30 PM–2:30 PM   HS601   Professional Ethics  (Block A Hall 2)  [2 days to prepare]
  Tue 22 Dec  9:30 AM–12:30 PM  CS604L  Networks Lab (practical)  (Lab 4)  [no day off before]

CLASHES (2):
  ✗ CS602 and CS613 overlap by 90 min on Wed 16 Dec
  ✗ CS621 and OE632 overlap by 120 min on Thu 17 Dec
  · 3 exam days in a row: Wed 16 Dec – Fri 18 Dec
  · 2 exam days in a row: Mon 21 Dec – Tue 22 Dec
```

```
$ node lib/cli.js samples/endsem-timetable.csv --plan
Core: CS601, CS602, CS603, CS604L, HS601
Professional Elective III: pick 1 of CS611, CS612, CS613, CS614
Professional Elective IV: pick 1 of CS621, CS622, CS623, CS624
Open Elective II: pick 1 of OE631, OE632, OE633, OE634

29 of 64 combinations are clash-free.

#1  electives: CS611, CS621, OE631
...
```

## CSV format

| Column | Required | Accepted headers (case-insensitive) | Examples |
|---|---|---|---|
| code | yes | code, course code, paper code, subject code, course | `CS601` |
| name | no | name, course name, title, subject | `Compiler Design` |
| date | yes | date, exam date, day | `14/12/2026`, `2026-12-14`, `14 Dec 2026` |
| start | yes | start, start time, from, time | `10:00 AM`, `14:00`, `10:00-13:00` |
| end | no | end, end time, to | `1:00 PM` |
| duration | no | duration, mins, minutes | `180`, `3h`, `2h30m` |
| venue | no | venue, room, hall | `Block A Hall 1` |
| basket | no | basket, group, elective group, category | `Open Elective II` (empty = core) |

With neither end nor duration, an exam is assumed to last 3 hours (and a warning says so).

## Design notes

- **Pure core, thin shells.** `parse.ts`, `analyze.ts`, `plan.ts` and `ics.ts` are pure functions over plain data; `cli.ts` and `index.html` only do I/O. That's what lets the browser demo import the exact compiled modules the CLI uses.
- **Dates as day numbers in UTC.** All day arithmetic uses `Date.UTC`, so a laptop in IST and a CI server in UTC agree on what "the next day" is.
- **Exhaustive planning.** Combinations are generated lazily (subsets × cartesian product) and capped at 20,000 so a giant sheet can't freeze the page. Real elective baskets are small, so exhaustive search beats heuristics here and gives an exact clash-free count.
- **Ranking is a weighted score**: clash 10000, tight day 500, same-day pair 100, each day of the longest run 20, each exam with no day off before 5. It's a judgement call (one exam a day for six days vs. two exams one day and a free day after), and the weights in `score()` are easy to change.
- **Floating times in the .ics**: exams are written without a time zone, so "10:00" stays 10:00 on whatever device imports it, which is what a printed timetable means.

## Limitations

- An "end" time like `1:00` after a `10:00` start is read as 1 PM. A 24-hour sheet with exams past midnight isn't supported (no one schedules those).
- It can't know about university rules such as "a student may have at most two exams per day"; it reports the facts and you judge.
- Course codes are matched exactly after removing spaces and upper-casing; `CS-601` and `CS601` are different courses.

## Ideas to extend this

1. **Room-side view**: flip it around for the exam cell: given each student's registrations (a second CSV), list every student who has a clash before the timetable is published.
2. **PDF import**: most timetables are published as PDFs; add a table extractor (pdf.js in the browser) that produces this CSV.
3. **Shareable selection**: encode the chosen courses in the URL hash so classmates can open the same view.
