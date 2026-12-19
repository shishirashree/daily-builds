import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import {
  parseDate, isoDate, weekday, weekOfMonth,
  canMissNow, mustAttendNow, termBudget, meetsTarget, percent,
  parseSemester, InputError, analyse, classDays, whatIf, planDaysOff, advice, fmtPct,
} from "../lib/index.js";

const SAMPLE = readFileSync(new URL("../samples/sem-3.txt", import.meta.url), "utf8");
const d = (s) => parseDate(s);

const mini = (subjects, timetable, extra = "") => `as of: 2027-01-01
last day: 2027-01-31
target: 75
${extra}
[subjects]
${subjects}
[timetable]
${timetable}`;

test("dates: formats, validation, weekdays", () => {
  assert.equal(isoDate(d("26/01/2027")), "2027-01-26");
  assert.equal(isoDate(d("26.01.2027")), "2027-01-26");
  assert.equal(d("2027-02-29"), null);
  assert.equal(d("31/04/2027"), null);
  assert.equal(d("tomorrow"), null);
  assert.equal(weekday(d("2027-01-26")), 2); // Tuesday
  assert.equal(weekday(d("1969-12-28")), 0); // negative day numbers too
  assert.equal(weekOfMonth(d("2027-01-14")), 2);
  assert.equal(weekOfMonth(d("2027-01-29")), 5);
});

test("math: exact thresholds with no floating-point slop", () => {
  assert.ok(meetsTarget(3, 4, 75));
  assert.ok(!meetsTarget(2, 3, 75));
  assert.equal(canMissNow(30, 40, 75), 0); // exactly 75%
  assert.equal(canMissNow(31, 40, 75), 1); // 31/41 = 75.6%
  assert.equal(canMissNow(36, 40, 75), 8); // 36/48 = 75%
  assert.equal(mustAttendNow(30, 40, 75), 0);
  assert.equal(mustAttendNow(20, 30, 75), 10); // 30/40
  assert.equal(mustAttendNow(29, 40, 75), 4); // 33/44 = 75%
  assert.equal(mustAttendNow(9, 10, 100), Infinity);
  assert.equal(percent(0, 0), 100);
});

test("math: term budget matches brute force", () => {
  for (let held = 0; held <= 30; held++) {
    for (let a = 0; a <= held; a++) {
      for (const r of [0, 5, 17]) {
        for (const t of [75, 80, 66.5]) {
          let best = -Infinity;
          for (let s = 0; s <= r; s++) if ((a + r - s) * 100 >= t * (held + r)) best = s;
          const got = termBudget(a, held, r, t);
          if (best === -Infinity) assert.ok(got < 0, `a=${a} h=${held} r=${r} t=${t} got ${got}`);
          else assert.equal(Math.min(got, r), best, `a=${a} h=${held} r=${r} t=${t}`);
        }
      }
    }
  }
  // negative budget says how many classes short perfect attendance falls
  assert.equal(termBudget(10, 30, 10, 75), -10); // 20/40 needs 30
});

test("parse: sample file", () => {
  const sem = parseSemester(SAMPLE);
  assert.equal(sem.subjects.length, 6);
  assert.equal(sem.subjects.find((s) => s.name === "DBMS Lab").target, 80);
  assert.equal(sem.subjects.find((s) => s.name === "DBMS").target, 75);
  assert.equal(sem.condonation, 65);
  assert.equal(sem.reserve, 1);
  assert.equal(sem.holidays.length, 5);
  assert.deepEqual(sem.timetable.find((r) => r.weekday === 6).weeks, [1, 3, 5]);
  assert.deepEqual(sem.timetable.find((r) => r.weekday === 2).slots, [
    { subject: "Computer Networks", count: 1 },
    { subject: "DBMS Lab", count: 2 },
  ]);
});

test("parse: every problem reported with a line number and a hint", () => {
  const bad = `as of: 2027-13-01
target: 120
[subjects]
DBMS 20/18
OS 10/12
[timetable]
Mon: OS, DMBS
Funday: OS
[holidays]
someday Party`;
  try {
    parseSemester(bad);
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof InputError);
    const msg = e.problems.map((p) => `${p.line}:${p.message}`).join("\n");
    assert.match(msg, /^1:.*not a date/m);
    assert.match(msg, /^2:target must be/m);
    assert.match(msg, /^4:DBMS: attended \(20\) can't be more/m);
    assert.match(msg, /^7:"DMBS" is not in \[subjects\]/m);
    assert.match(msg, /^8:"Funday" is not a day/m);
    assert.match(msg, /^10:expected "2027-01-26 Label"/m);
    assert.match(msg, /^0:missing "last day/m);
  }
  // typo close to a real subject gets a suggestion
  try {
    parseSemester(mini("DBMS 1/1\nOS 1/1", "Mon: DMBS"));
  } catch (e) {
    assert.match(e.message, /did you mean "DBMS"/);
  }
});

test("classDays: holidays, alternate Saturdays and multi-period labs", () => {
  const sem = parseSemester(SAMPLE);
  const days = classDays(sem);
  const iso = days.map((x) => isoDate(x.date));
  assert.ok(!iso.includes("2026-12-25"));
  assert.ok(!iso.includes("2026-12-30")); // winter break
  assert.ok(!iso.includes("2027-02-17")); // mid-sems
  assert.ok(iso.includes("2027-01-02") === false); // 1st Saturday but inside winter break
  assert.ok(iso.includes("2027-01-16")); // 3rd Saturday
  assert.ok(!iso.includes("2027-01-09")); // 2nd Saturday off
  assert.ok(!iso.includes("2026-12-19")); // the as-of day itself is already counted
  assert.ok(!iso.includes("2027-02-27")); // the last day is a 4th Saturday, so no classes
  assert.ok(iso.includes("2027-02-26"));
  const tue = days.find((x) => isoDate(x.date) === "2026-12-22");
  assert.equal(tue.classes.get("DBMS Lab"), 2);
});

test("analyse: statuses for each case", () => {
  const text = mini(
    "Safe 30/30\nTight 30/40\nRecover 7/10\nCondone 10/20\nLost 0/20",
    "Mon: Safe, Tight, Recover, Condone, Lost",
    "condonation: 50",
  );
  // Mondays after 1 Jan 2027 up to 31 Jan: 4, 11, 18, 25 -> 4 classes each
  const r = analyse(parseSemester(text));
  const by = Object.fromEntries(r.subjects.map((s) => [s.name, s]));
  assert.equal(by.Safe.remaining, 4);
  assert.equal(by.Safe.status, "safe");
  assert.equal(by.Safe.canMiss, 4); // capped at the classes actually left
  assert.equal(by.Tight.status, "tight"); // 34/44 = 77%, 33/44 = 75% -> can miss 1
  assert.equal(by.Tight.canMiss, 1);
  assert.equal(by.Recover.status, "recover"); // 7/10 -> 9/12 after two Mondays
  assert.equal(by.Recover.mustAttend, 2);
  assert.equal(isoDate(by.Recover.backOnTrack), "2027-01-11");
  assert.equal(by.Recover.canMiss, 0); // 11/14 = 78.6%, 10/14 = 71.4%
  assert.equal(by.Condone.status, "condonation"); // best 14/24 = 58.3%, above the 50% floor
  assert.equal(by.Condone.shortBy, -4); // needs 18 of 24
  assert.equal(by.Lost.status, "lost"); // best 4/24
  assert.match(advice(by.Condone, 50), /above the 50% condonation floor/);
  assert.match(advice(by.Tight, null), /Only 1 class of slack/);
});

test("analyse: condonation vs lost, and recover with a date", () => {
  const text = mini("A 7/10\nB 2/10\nC 12/16", "Mon: A, B, C\nWed: A, C", "condonation: 60");
  // Mon 4,11,18,25 + Wed 6,13,20,27 -> A and C get 8 classes, B gets 4
  const r = analyse(parseSemester(text));
  const [A, B, C] = r.subjects;
  assert.equal(A.status, "recover"); // 7/10 -> 8/11 = 72.7%, 9/12 = 75%
  assert.equal(isoDate(A.backOnTrack), "2027-01-06");
  assert.equal(A.canMiss, 1); // best 15/18; 14/18 = 77.8%, 13/18 = 72.2%
  assert.equal(B.status, "lost"); // 6/14 = 42.8% < 60
  assert.equal(C.status, "safe"); // 12/16 = 75%
  assert.match(advice(A, 60), /Attend the next 2 classes without a break, back to 75% on Wed 6 Jan/);
  assert.match(advice(B, 60), /Can't reach 75% this term/);
});

test("whatIf: skipping dates removes exactly those classes", () => {
  const r = analyse(parseSemester(SAMPLE));
  const out = whatIf(r, [d("2026-12-22"), d("2026-12-25")]); // Tue (CN + lab x2), Christmas
  const lab = out.find((o) => o.name === "DBMS Lab");
  assert.equal(lab.missed, 2);
  assert.equal(out.find((o) => o.name === "Computer Networks").missed, 1);
  assert.equal(out.find((o) => o.name === "DBMS").missed, 0);
  assert.ok(out.every((o) => o.ok));
});

test("planDaysOff: never pushes a subject below target, respects reserve and weekday filter", () => {
  const r = analyse(parseSemester(SAMPLE));
  for (const reserve of [0, 1, 3]) {
    const plan = planDaysOff(r, { reserve });
    assert.ok(plan.outcomes.every((o) => o.ok), `reserve ${reserve}`);
    for (const s of r.subjects) {
      const o = plan.outcomes.find((x) => x.name === s.name);
      assert.ok(o.missed <= Math.max(0, s.canMiss - reserve), `${s.name} misses ${o.missed} with reserve ${reserve}`);
    }
  }
  const fri = planDaysOff(r, { reserve: 0, allowedWeekdays: [5] });
  assert.ok(fri.skip.length > 0);
  assert.ok(fri.skip.every((x) => weekday(x.date) === 5));
  // a subject below target isn't skipped before it is back on track
  const dm = r.subjects.find((s) => s.name === "Discrete Maths");
  const plan = planDaysOff(r, { reserve: 0 });
  for (const day of plan.skip) if (day.classes.has("Discrete Maths")) assert.ok(day.date > dm.backOnTrack);
  // more reserve never gives more days off
  assert.ok(planDaysOff(r, { reserve: 0 }).skip.length >= planDaysOff(r, { reserve: 2 }).skip.length);
});

test("fmtPct never rounds a shortfall up to the target", () => {
  assert.equal(fmtPct(74.96), "74.9%");
  assert.equal(fmtPct(75), "75.0%");
});

test("cli: report, plan, json and exit codes", () => {
  const cli = new URL("../lib/cli.js", import.meta.url).pathname;
  const sample = new URL("../samples/sem-3.txt", import.meta.url).pathname;
  const out = execFileSync("node", [cli, sample, "--plan"], { encoding: "utf8" });
  assert.match(out, /Whole days you can take off/);
  const json = JSON.parse(execFileSync("node", [cli, sample, "--json", "--skip", "2027-01-08"], { encoding: "utf8" }));
  assert.equal(json.subjects.length, 6);
  assert.equal(json.whatIf.find((o) => o.name === "Economics").missed, 1);
  const bad = spawnSync("node", [cli, sample, "--skip", "someday"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not a date/);
});
