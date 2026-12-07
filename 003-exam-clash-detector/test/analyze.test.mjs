import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTimetable, analyze, score, plan, basketsFromExams, toIcs } from "../lib/index.js";

const sample = parseTimetable(readFileSync(new URL("../samples/endsem-timetable.csv", import.meta.url), "utf8"));
const T = (rows) => parseTimetable("code,date,start,end\n" + rows.join("\n")).exams;

test("the sample timetable parses cleanly", () => {
  assert.deepEqual(sample.errors, []);
  assert.equal(sample.exams.length, 17);
});

test("overlapping exams on the same day are clashes with the overlap in minutes", () => {
  const r = analyze(sample.exams, ["CS602", "CS613", "CS621", "OE632"]);
  assert.equal(r.verdict, "clash");
  assert.deepEqual(r.clashes.map((c) => [c.a.code, c.b.code, c.overlap]), [["CS602", "CS613", 90], ["CS621", "OE632", 120]]);
});

test("touching exams (one ends as the next starts) are not a clash but are tight", () => {
  const r = analyze(T(["A,2026-12-14,10:00,13:00", "B,2026-12-14,13:00,16:00"]), ["A", "B"]);
  assert.equal(r.clashes.length, 0);
  assert.equal(r.sameDay[0].gap, 0);
  assert.equal(r.sameDay[0].tight, true);
  assert.equal(r.verdict, "tight");
});

test("minGap controls what counts as tight", () => {
  const ex = T(["A,2026-12-14,10:00,12:00", "B,2026-12-14,12:45,14:00"]);
  assert.equal(analyze(ex, ["A", "B"]).sameDay[0].tight, true);
  assert.equal(analyze(ex, ["A", "B"], { minGap: 30 }).sameDay[0].tight, false);
  assert.equal(analyze(ex, ["A", "B"], { minGap: 30 }).verdict, "ok");
});

test("three exams in a day report only neighbouring gaps", () => {
  const r = analyze(T(["A,2026-12-14,09:00,10:00", "B,2026-12-14,11:00,12:00", "C,2026-12-14,14:00,15:00"]), ["A", "B", "C"]);
  assert.deepEqual(r.sameDay.map((p) => p.a.code + p.b.code), ["AB", "BC"]);
});

test("two papers of the same course never clash with each other", () => {
  const r = analyze(T(["A,2026-12-14,09:00,12:00", "A,2026-12-14,10:00,11:00"]), ["A"]);
  assert.equal(r.clashes.length, 0);
});

test("back-to-back streaks cross month ends and ignore gaps", () => {
  const r = analyze(T(["A,2026-11-30,10:00,13:00", "B,2026-12-01,10:00,13:00", "C,2026-12-02,10:00,13:00", "D,2026-12-05,10:00,13:00"]), ["a", "b", "c", "d"]);
  assert.equal(r.streaks.length, 1);
  assert.deepEqual([r.streaks[0].from, r.streaks[0].to, r.streaks[0].days], ["2026-11-30", "2026-12-02", 3]);
  assert.deepEqual(r.prep.map((p) => p.daysSincePrevious), [null, 0, 0, 2]);
  assert.deepEqual(r.span, { first: "2026-11-30", last: "2026-12-05", days: 6 });
  assert.equal(analyze(r.exams, ["A", "B", "C"], { streakLength: 4 }).streaks.length, 0);
});

test("unknown codes are reported and an empty pick is 'empty'", () => {
  const r = analyze(sample.exams, ["cs 601", "NOPE1"]);
  assert.deepEqual(r.unknown, ["NOPE1"]);
  assert.equal(r.exams.length, 1);
  assert.equal(analyze(sample.exams, []).verdict, "empty");
});

test("score: a clash outweighs everything else", () => {
  const clash = analyze(sample.exams, ["CS602", "CS613"]);
  const busy = analyze(sample.exams, ["CS601", "CS611", "CS614", "CS602", "CS612", "CS621", "CS603", "CS622"]);
  assert.ok(score(clash) > score(busy));
});

test("baskets come from the group column", () => {
  const { core, baskets } = basketsFromExams(sample.exams, { "Open Elective II": 2 });
  assert.deepEqual(core, ["CS601", "CS602", "CS603", "CS604L", "HS601"]);
  assert.equal(baskets.length, 3);
  assert.deepEqual(baskets.find((b) => b.name === "Professional Elective III").options, ["CS611", "CS612", "CS613", "CS614"]);
  assert.equal(baskets.find((b) => b.name === "Open Elective II").pick, 2);
});

test("plan tries every combination and ranks clash-free ones first", () => {
  const { core, baskets } = basketsFromExams(sample.exams);
  const res = plan(sample.exams, core, baskets, { top: 64 });
  assert.equal(res.total, 64);
  assert.equal(res.checked, 64);
  assert.equal(res.clashFree, res.plans.filter((p) => !p.report.clashes.length).length);
  assert.ok(res.clashFree > 0 && res.clashFree < 64);
  for (let i = 1; i < res.plans.length; i++) assert.ok(res.plans[i - 1].score <= res.plans[i].score);
  assert.equal(res.plans[0].report.clashes.length, 0);
  // CS613 always clashes with core CS602, so it can never be in a clash-free plan
  assert.ok(res.plans.filter((p) => !p.report.clashes.length).every((p) => !p.codes.includes("CS613")));
});

test("plan respects maxCombos and picks of 2", () => {
  const { core, baskets } = basketsFromExams(sample.exams, { "Open Elective II": 2 });
  const res = plan(sample.exams, core, baskets, { maxCombos: 10 });
  assert.equal(res.total, 4 * 4 * 6);
  assert.equal(res.checked, 10);
  assert.equal(res.plans[0].codes.length, 4);
  assert.throws(() => plan(sample.exams, core, [{ name: "X", options: ["A"], pick: 2 }]), /can't pick 2/);
});

test("ics export has one event per exam with floating local times, escaping and folding", () => {
  const ex = parseTimetable('code,name,date,start,end,venue\nA1,"Law, Ethics; and Society — a very long course title that will need folding",2026-12-14,10:00,13:00,"Hall 1, Block A"\n').exams;
  const ics = toIcs(ex, new Date("2026-12-07T00:00:00Z"));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261214T100000\r\n/);
  assert.match(ics, /DTEND:20261214T130000\r\n/);
  assert.match(ics, /DTSTAMP:20261207T000000Z/);
  assert.match(ics, /LOCATION:Hall 1\\, Block A/);
  assert.match(ics, /Law\\, Ethics\; and/);
  assert.ok(ics.split("\r\n").every((l) => l.length <= 75));
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});
