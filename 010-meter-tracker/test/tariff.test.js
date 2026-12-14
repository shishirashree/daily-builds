import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSlabs, slabsToText, billFor, nextSlab, cycleBounds, cycleReport } from '../src/tariff.js';
import { analyseReadings } from '../src/readings.js';
import { parseWhen, isoDay, addDays } from '../src/dates.js';

const slabs = [{ upTo: 100, rate: 3.5 }, { upTo: 200, rate: 4.95 }, { upTo: null, rate: 7.6 }];

test('parseSlabs reads several spellings and round-trips', () => {
  assert.deepEqual(parseSlabs('100 3.5\n200: ₹4.95  # second slab\n\nabove @ 7.6'), slabs);
  assert.deepEqual(parseSlabs(slabsToText(slabs)), slabs);
  assert.deepEqual(parseSlabs('* 6'), [{ upTo: null, rate: 6 }]);
});

test('parseSlabs explains mistakes with line numbers', () => {
  assert.throws(() => parseSlabs(''), /at least one slab/);
  assert.throws(() => parseSlabs('100 3\n50 4'), /line 2: 50 must be more than the previous limit 100/);
  assert.throws(() => parseSlabs('* 3\n100 4'), /line 2: nothing can come after/);
  assert.throws(() => parseSlabs('hundred 3'), /line 1/);
});

test('telescopic bill charges each slab at its own rate', () => {
  const b = billFor(250, { slabs, fixed: 120 });
  assert.equal(b.energy, 100 * 3.5 + 100 * 4.95 + 50 * 7.6);
  assert.equal(b.total, b.energy + 120);
  assert.equal(b.lines.length, 3);
  assert.equal(billFor(0, { slabs }).total, 0);
});

test('whole-consumption bill charges every unit at the reached slab', () => {
  assert.equal(billFor(100, { slabs, mode: 'whole' }).total, 350);
  assert.equal(billFor(101, { slabs, mode: 'whole' }).total, 499.95);
});

test('finite last slab still bills the excess', () => {
  assert.equal(billFor(12, { slabs: [{ upTo: 10, rate: 2 }] }).total, 24);
});

test('nextSlab', () => {
  assert.deepEqual(nextSlab(80, { slabs }), { boundary: 100, unitsLeft: 20, rate: 3.5, nextRate: 4.95 });
  assert.equal(nextSlab(250, { slabs }), null);
});

test('cycleBounds: monthly, mid-month start, bimonthly', () => {
  const b = (d, c) => { const x = cycleBounds(parseWhen(d), c); return [isoDay(x.start), isoDay(x.end)]; };
  assert.deepEqual(b('2026-12-14', { startDay: 1 }), ['2026-12-01', '2027-01-01']);
  assert.deepEqual(b('2026-12-03', { startDay: 5 }), ['2026-11-05', '2026-12-05']);
  assert.deepEqual(b('2026-01-02', { startDay: 5 }), ['2025-12-05', '2026-01-05']);
  assert.deepEqual(b('2026-12-14', { startDay: 1, months: 2 }), ['2026-11-01', '2027-01-01']);
  assert.deepEqual(b('2026-12-14', { startDay: 1, months: 2, anchorMonth: 2 }), ['2026-12-01', '2027-02-01']);
});

test('cycleReport projects at recent pace and finds slab crossings', () => {
  const rs = []; let v = 0;
  for (let i = 0; i <= 40; i++) { rs.push({ date: addDays('2026-11-01', i), value: v }); v += 10; }
  const a = analyseReadings(rs);
  const meter = { tariff: { slabs, fixed: 0 }, cycle: { startDay: 1 } };
  const r = cycleReport(a.intervals, meter, parseWhen('2026-12-11'));
  assert.equal(r.used, 100);
  assert.equal(r.daysLeft, 21);
  assert.equal(r.projected, 310);
  assert.deepEqual(r.slab.crossings.map((c) => [c.boundary, c.day]), [[200, '21 Dec']]);
  assert.equal(r.slab.target.perDay, 100 / 21);
  assert.equal(r.slab.target.saving, Math.round(110 * 7.6 * 100) / 100);
  assert.equal(r.projectedBill.total, 350 + 495 + 110 * 7.6);
});

test('cycleReport fills days before the first reading at pace', () => {
  const a = analyseReadings([{ date: '2026-12-05', value: 0 }, { date: '2026-12-11', value: 60 }]);
  const r = cycleReport(a.intervals, { tariff: { slabs }, cycle: { startDay: 1 } }, parseWhen('2026-12-11'));
  assert.equal(r.estimatedDays, 4);
  assert.equal(r.used, 100);
});
