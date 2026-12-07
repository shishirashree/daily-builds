import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, parseDate, parseTime, parseDuration, parseTimetable, fmtTime, fmtDate } from "../lib/index.js";

test("parseCsv handles quotes, escaped quotes, CRLF and BOM", () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\r\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'he said "hi"']]);
});

test("parseDate reads Indian, ISO and written dates", () => {
  assert.equal(parseDate("14/12/2026"), "2026-12-14");
  assert.equal(parseDate("03/04/2026"), "2026-04-03");
  assert.equal(parseDate("03/04/2026", false), "2026-03-04");
  assert.equal(parseDate("2026-12-14"), "2026-12-14");
  assert.equal(parseDate("14-12-26"), "2026-12-14");
  assert.equal(parseDate("14 Dec 2026"), "2026-12-14");
  assert.equal(parseDate("Mon, 14th December 2026"), "2026-12-14");
  assert.equal(parseDate("December 14, 2026"), "2026-12-14");
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("someday"), null);
});

test("parseTime reads 24h, 12h and dotted times", () => {
  assert.equal(parseTime("14:00"), 840);
  assert.equal(parseTime("9.30"), 570);
  assert.equal(parseTime("9:30 AM"), 570);
  assert.equal(parseTime("2 PM"), 840);
  assert.equal(parseTime("12:00 PM"), 720);
  assert.equal(parseTime("12:15 am"), 15);
  assert.equal(parseTime("1430"), 870);
  assert.equal(parseTime("25:00"), null);
  assert.equal(parseTime("13 PM"), null);
  assert.equal(parseTime("noonish"), null);
});

test("parseDuration reads minutes and hours", () => {
  assert.equal(parseDuration("180"), 180);
  assert.equal(parseDuration("3h"), 180);
  assert.equal(parseDuration("2.5 hrs"), 150);
  assert.equal(parseDuration("2h30m"), 150);
  assert.equal(parseDuration("1:30"), 90);
  assert.equal(parseDuration("long"), null);
});

test("parseTimetable maps header aliases and sorts exams", () => {
  const csv = "Paper Code,Subject,Exam Date,From,To,Room,Basket\nma201,Maths,15/12/2026,2 PM,5 PM,H1,\nph101,Physics,14/12/2026,10:00,13:00,H2,Science\n";
  const { exams, errors } = parseTimetable(csv);
  assert.deepEqual(errors, []);
  assert.equal(exams.length, 2);
  assert.equal(exams[0].code, "PH101");
  assert.equal(exams[0].group, "Science");
  assert.equal(exams[1].start, 840);
  assert.equal(exams[1].venue, "H1");
  assert.equal(exams[1].line, 2);
});

test("time ranges, durations and the 3-hour default", () => {
  const csv = "code,date,time,duration\nA1,2026-12-14,10:00-13:00,\nB1,2026-12-15,10:00,90\nC1,2026-12-16,10:00,\n";
  const { exams } = parseTimetable(csv);
  assert.deepEqual(exams.map((e) => e.end), [780, 690, 780]);
});

test("12-hour end times without AM/PM are read as afternoon", () => {
  const { exams } = parseTimetable("code,date,start,end\nX,2026-12-14,10:00,1:00\n");
  assert.equal(exams[0].end, 780);
});

test("bad rows become line-numbered errors and good rows survive", () => {
  const csv = "code,date,start,end\nA1,2026-12-14,10:00,13:00\n,2026-12-14,10:00,13:00\nB2,32/12/2026,10:00,13:00\nC3,2026-12-15,ten,13:00\nD4,2026-12-15,15:00,14:00\n";
  const { exams, errors } = parseTimetable(csv);
  assert.equal(exams.length, 1);
  assert.deepEqual(errors.map((e) => e.line), [3, 4, 5, 6]);
  assert.match(errors[1].message, /can't read the date/);
  assert.match(errors[3].message, /before it starts/);
});

test("missing required columns is a single clear error", () => {
  const { exams, errors } = parseTimetable("subject,room\nMaths,H1\n");
  assert.equal(exams.length, 0);
  assert.match(errors[0].message, /Missing required column\(s\): code, date, start/);
});

test("empty input", () => {
  assert.match(parseTimetable("  \n").errors[0].message, /empty/);
});

test("formatting helpers", () => {
  assert.equal(fmtTime(570), "9:30 AM");
  assert.equal(fmtTime(720), "12:00 PM");
  assert.equal(fmtTime(0), "12:00 AM");
  assert.equal(fmtDate("2026-12-14"), "Mon 14 Dec");
});
