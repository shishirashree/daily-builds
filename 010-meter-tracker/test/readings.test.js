import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseReadings, parseValue, checkReading } from '../src/readings.js';
import { parseWhen } from '../src/dates.js';

const R = (date, value, extra = {}) => ({ id: date + value, date, value, ...extra });

test('usage intervals from simple readings', () => {
  const a = analyseReadings([R('2026-12-03', 120), R('2026-12-01', 100), R('2026-12-04', 125)]);
  assert.deepEqual(a.intervals.map((i) => [i.usage, i.days, i.rate]), [[20, 2, 10], [5, 1, 5]]);
  assert.equal(a.issues.length, 0);
});

test('times split days and are optional', () => {
  const a = analyseReadings([R('2026-12-01', 10, { time: '06:00' }), R('2026-12-01', 12, { time: '18:00' })]);
  assert.equal(a.intervals[0].days, 0.5);
  assert.equal(a.intervals[0].rate, 4);
});

test('rollover on a 5-digit meter is unwrapped', () => {
  const a = analyseReadings([R('2026-12-01', 99990), R('2026-12-02', 5), R('2026-12-03', 20)], { digits: 5 });
  assert.deepEqual(a.intervals.map((i) => i.usage), [15, 15]);
  assert.equal(a.issues.length, 0);
});

test('without digit count, a drop is a suspect reading, not negative usage', () => {
  const a = analyseReadings([R('2026-12-01', 99990), R('2026-12-02', 5), R('2026-12-03', 20)]);
  assert.ok(a.intervals.every((i) => i.usage >= 0));
});

test('a single typo is flagged and skipped, the rest kept', () => {
  const a = analyseReadings([R('2026-12-01', 45100), R('2026-12-02', 46110), R('2026-12-03', 45120), R('2026-12-04', 45130)]);
  assert.equal(a.issues.length, 1);
  assert.equal(a.issues[0].value, 46110);
  assert.match(a.issues[0].issue, /higher than the later reading 45120/);
  assert.deepEqual(a.intervals.map((i) => i.usage), [20, 10]);
});

test('a too-low typo is flagged as lower than earlier', () => {
  const a = analyseReadings([R('2026-12-01', 500), R('2026-12-02', 510), R('2026-12-03', 51), R('2026-12-04', 530)]);
  assert.equal(a.issues[0].value, 51);
  assert.match(a.issues[0].issue, /lower than an earlier reading/);
});

test('meter replacement starts a new segment with no usage across it', () => {
  const a = analyseReadings([R('2026-12-01', 900), R('2026-12-02', 910), R('2026-12-03', 0, { replaced: true }), R('2026-12-04', 8)]);
  assert.deepEqual(a.intervals.map((i) => i.usage), [10, 8]);
  assert.equal(a.issues.length, 0);
});

test('duplicates are dropped and same-time conflicts flagged', () => {
  const a = analyseReadings([R('2026-12-01', 1), R('2026-12-01', 1), R('2026-12-02', 3), R('2026-12-02', 4)]);
  assert.deepEqual(a.issues.map((i) => i.status), ['duplicate', 'suspect']);
  assert.deepEqual(a.intervals.map((i) => i.usage), [2]);
});

test('no floating point dust in usage', () => {
  const a = analyseReadings([R('2026-12-01', 1284.512), R('2026-12-02', 1285.131)]);
  assert.equal(a.intervals[0].usage, 0.619);
});

test('parseValue and checkReading', () => {
  assert.equal(parseValue(' 45,231.5 '), 45231.5);
  assert.throws(() => parseValue('45a'), /not a meter reading/);
  assert.throws(() => parseValue('-3'), /not a meter reading/);
  assert.equal(checkReading({ date: '2026-12-01', value: 3 }), null);
  assert.match(checkReading({ date: '2026-02-30', value: 3 }), /real calendar date/);
  assert.match(checkReading({ date: '2026-12-01', time: '25:00', value: 3 }), /valid time/);
  assert.equal(parseWhen('03/12/2026'), parseWhen('2026-12-03'));
});
