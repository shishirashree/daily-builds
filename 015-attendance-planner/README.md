# Attendance Planner

**Live demo:** https://shishirashree.github.io/daily-builds/015-attendance-planner/

Know exactly how many classes you can still miss, or must attend, in every subject to stay above 75%. It counts the classes actually left in your term from your timetable and holiday list, and plans whole days off that don't push any subject below the line.

## The problem

Most Indian colleges and universities debar students from end-semester exams if their attendance in any subject is below 75% (sometimes 80% for labs). Students track this by hand: they open the portal, see "DBMS 38/48", and try to work out in their heads whether they can skip Friday.

The usual "attendance calculators" online only answer "how many classes in a row could I miss right now". That is the wrong question. What matters is where you will be on the **last day of term**, and that depends on:

- how many classes of each subject are actually left, which means knowing the timetable, the holidays, mid-sem breaks and that the 2nd and 4th Saturdays are off;
- labs that count as two periods;
- the fact that skipping a **day** hits three subjects at once, and one of them may already be tight;
- subjects that are already below 75% and need to be climbed back, which you can't fix by "attending more later" if not enough classes are left.

Getting it wrong means a detention, a condonation fee or a lost semester. Getting it too cautious means sitting through classes you didn't need to.

## How this solves it

You write one small text file with your counts, your weekly timetable and the holiday calendar. The tool lists every remaining teaching day and, for each subject, tells you:

| What | Example |
|------|---------|
| Classes left this term | 24 |
| How many of them you can miss and still finish at target | can miss 8 |
| If below target: how many classes in a row to attend, and the **date** you'll be back | attend the next 6, back to 75% on Thu 7 Jan |
| Best possible final % | 86.1% |
| Whether it's lost this term (or only saveable by condonation) | can't reach 75%: best is 71.4% |

Then it **plans whole days off**: it picks the days you can skip so that every subject still ends at or above its target, keeping a reserve of spare classes per subject for days you fall ill. You can restrict it to Mondays and Fridays for long weekends. A **what-if** mode shows where every subject ends up if you skip the specific dates you have in mind.

## Features

- Exact arithmetic in whole classes (`attended × 100 ≥ target × held`), so 75% of 4 is 3, never 2.9999
- Per-subject targets (`DBMS Lab 13/16 @80`)
- Multi-period classes (`DBMS Lab x2`) and alternate Saturdays (`Sat (1,3,5): ...`)
- Holiday ranges (`2026-12-28..2027-01-02 Winter break`), dates as `2027-01-26` or `26/01/2027`
- Condonation floor: tells "lost" apart from "attend everything and file medical paperwork"
- Day-off planner that never skips a below-target subject until it's back on track
- Every input mistake reported with its line number, and a "did you mean" for misspelt subject names
- CLI with JSON output and CI-style exit codes; the **same compiled modules** run the web page

## Run it

Requires Node 18+.

```bash
cd 015-attendance-planner
npm install          # TypeScript compiler only; there are no runtime dependencies
npm test             # compiles src/ to lib/ and runs the tests
node lib/cli.js samples/sem-3.txt --plan
```

Other options:

```bash
node lib/cli.js samples/sem-3.txt --skip 2027-01-08,2027-01-22    # what if I skip these dates?
node lib/cli.js samples/sem-3.txt --plan --only mon,fri --reserve 0 # long weekends only, no reserve
node lib/cli.js my-sem.txt --as-of today --json                    # machine-readable
```

Exit code is `0` if every subject can still finish at target, `1` if any can't, `2` on bad input.

To open the web version locally, serve the folder (ES modules don't load from `file://`):

```bash
python3 -m http.server 8000   # then open http://localhost:8000/
```

## The semester file

```text
as of: 2026-12-19        # counts below are up to and including this date
last day: 2027-02-27     # last teaching day
target: 75
condonation: 65          # optional
reserve: 1               # optional: classes per subject kept spare for sick days

[subjects]
DBMS              38/48
DBMS Lab          13/16  @80

[timetable]
Mon: DBMS, Operating Systems, Discrete Maths
Tue: Computer Networks, DBMS Lab x2
Sat (1,3,5): Computer Networks, Discrete Maths

[holidays]
2027-01-26 Republic Day
2026-12-28..2027-01-02 Winter break
```

`samples/sem-3.txt` is a complete **sample** for a made-up student.

## Example output

```text
$ node lib/cli.js samples/sem-3.txt --plan
Attendance as of Sat 19 Dec · term ends Sat 27 Feb · 41 teaching days left

Subject                    Now       %  Left  Can miss    Best  Status
DBMS                     38/48   79.1%    24         8   86.1%  SAFE
Operating Systems        41/50   82.0%    23         9   87.6%  SAFE
Discrete Maths           33/46   71.7%    27         5   82.1%  RECOVER
Computer Networks        36/42   85.7%    17         8   89.8%  SAFE
Economics                20/30   66.6%    15         1   77.7%  RECOVER
DBMS Lab                 13/16   81.2%    14         3   90.0%  SAFE

• Discrete Maths: Below 75%. Attend the next 6 classes without a break, back to 75% on Thu 7 Jan. After that you can miss 5 over the rest of term.
• Economics: Below 75%. Attend the next 10 classes without a break, back to 75% on Wed 3 Feb. After that you can miss 1 over the rest of term.
...

Whole days you can take off (5), still keeping 1 spare class per subject:
  Tue 22 Dec  Computer Networks, DBMS Lab ×2
  Mon 11 Jan  DBMS, Operating Systems, Discrete Maths
  Sat 16 Jan  Computer Networks, Discrete Maths
  Sat 30 Jan  Computer Networks, Discrete Maths
  Sat 6 Feb   Computer Networks, Discrete Maths

End of term if you take exactly those days off and attend the rest:
DBMS               misses  1  → ends at  84.7%  ok
...
```

## Design notes

- **Code layout.** `src/math.ts` is the pure arithmetic, `src/parse.ts` reads the file, `src/planner.ts` expands the timetable into class days and does the analysis and planning, `src/format.ts` writes sentences. `tsc` compiles to `lib/`, which is committed so the web page can import it directly with no bundler.
- **Percentages shown are truncated, not rounded** (74.96% shows as 74.9%), so the display never says you're at 75% when you aren't.
- **Day-off planning is a greedy heuristic.** Finding the largest set of days to skip under per-subject budgets is a multi-dimensional knapsack. The planner repeatedly takes the day that uses the smallest share of the remaining slack of the subjects it touches. It is always *safe* (tests check that no subject ends below target and the reserve is kept), but not guaranteed to find the maximum number of days.
- **"Can miss" assumes the term is evaluated at the end.** Some colleges also check attendance at internal cutoffs (before mid-sems, monthly). The "back on track" date and the rule that below-target subjects aren't skipped until then help with this, but the tool doesn't model multiple cutoff dates.

## Limitations

- Classes cancelled by the teacher, extra classes and timetable changes mid-term need you to edit the file (or update your counts and the `as of` date).
- Assumes one timetable for the whole term; odd/even week rotations other than "nth weekday of the month" aren't supported.
- Some colleges use an aggregate attendance rule instead of (or as well as) per subject; this tool checks per subject only.

## Ideas to extend this

1. **Multiple cutoff dates:** add `cutoff: 2027-02-10` lines and make the planner keep every subject above target at each cutoff, not only at the end.
2. **Optimal day-off plan:** replace the greedy with a small branch-and-bound or integer-programming search and compare how many extra days it finds on real timetables.
3. **Daily logging:** add `mark present`/`mark absent` commands that update the counts and `as of` date, so the file stays current without opening the portal.
