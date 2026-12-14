import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseReadings } from '../src/readings.js';
import { dailySeries, baselineBefore, findAlerts, usageBetween, median, fmtQty } from '../src/usage.js';
import { addDays, parseWhen, DAY } from '../src/dates.js';

// Build daily readings from a list of per-day usage values.
function build(usage, { start = '2026-11-01', v0 = 1000, time = '' } = {}) {
  const rs = []; let v = v0;
  usage.forEach((u, i) => { rs.push({ id: String(i), date: addDays(start, i), time, value: v }); v += u; });
  rs.push({ id: 'end', date: addDays(start, usage.length), time, value: v });
  return rs;
}
const elec = { kind: 'electricity', unit: 'kWh' };
const water = { kind: 'water', unit: 'kL' };

test('a 3-day interval spreads evenly over its days', () => {
  const a = analyseReadings([{ date: '2026-12-01', value: 0 }, { date: '2026-12-04', value: 30 }]);
  assert.deepEqual(dailySeries(a.intervals), { '2026-12-01': 10, '2026-12-02': 10, '2026-12-03': 10 });
});

test('partial edge days are scaled to a full-day rate, tiny slivers dropped', () => {
  const a = analyseReadings([{ date: '2026-12-01', time: '12:00', value: 0 }, { date: '2026-12-03', time: '03:00', value: 39 }]);
  const d = dailySeries(a.intervals);
  assert.equal(Math.round(d['2026-12-01']), 24); // half day, scaled
  assert.equal(Math.round(d['2026-12-02']), 24);
  assert.equal(d['2026-12-03'], undefined);      // 3 hours only
});

test('median and baseline need enough days', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  const d = dailySeries(analyseReadings(build([5, 5, 5, 9, 5, 5, 5])).intervals);
  assert.equal(baselineBefore(d, '2026-11-08'), 5);
  assert.equal(baselineBefore(d, '2026-11-05'), null);
});

test('usageBetween reports coverage', () => {
  const a = analyseReadings(build([10, 10]));
  const r = usageBetween(a.intervals, parseWhen('2026-10-30'), parseWhen('2026-11-02') + DAY / 2);
  assert.equal(r.usage, 15);
  assert.equal(r.coveredDays, 1.5);
});

test('steady use raises no alerts', () => {
  const rs = build(Array(30).fill(7));
  const a = analyseReadings(rs, elec);
  const { alerts, spikes } = findAlerts(elec, a, dailySeries(a.intervals), { today: '2026-12-01' });
  assert.equal(spikes.length, 0);
  assert.deepEqual(alerts, []);
});

test('a one-day spike is reported with its excess', () => {
  const use = Array(20).fill(7); use[15] = 17;
  const a = analyseReadings(build(use), elec);
  const { alerts } = findAlerts(elec, a, dailySeries(a.intervals), { today: '2026-11-21' });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'spike');
  assert.match(alerts[0].detail, /143% above your normal 7 kWh\/day; about 10 kWh extra/);
});

test('a small absolute wobble is not a spike', () => {
  const use = Array(20).fill(1); use[15] = 1.8; // +80% but only 0.8 kWh
  const a = analyseReadings(build(use), elec);
  assert.equal(findAlerts(elec, a, dailySeries(a.intervals)).spikes.length, 0);
});

test('sustained rise becomes one leak alert, not many spikes', () => {
  const use = [...Array(20).fill(0.6), ...Array(6).fill(0.9)];
  const a = analyseReadings(build(use), water);
  const { alerts } = findAlerts(water, a, dailySeries(a.intervals), { today: addDays('2026-11-01', 26) });
  assert.deepEqual(alerts.map((x) => x.kind), ['sustained']);
  assert.match(alerts[0].title, /stayed high for 6 days/);
  assert.match(alerts[0].detail, /900 L\/day vs normal 600 L\/day, about 1.8 kL extra/);
  assert.match(alerts[0].detail, /running toilet/);
});

test('no-use check: movement is a leak, no movement passes', () => {
  const base = build(Array(10).fill(0.5), { time: '07:00' });
  const last = base.at(-1).value;
  const leak = [...base, { id: 'n', date: '2026-11-11', time: '23:00', value: last + 0.4 }, { id: 'm', date: '2026-11-12', time: '06:00', value: last + 0.45, quiet: true }];
  let a = analyseReadings(leak, water);
  let al = findAlerts(water, a, dailySeries(a.intervals)).alerts;
  assert.equal(al[0].kind, 'leak');
  assert.match(al[0].detail, /50 L in 7 h/);
  const ok = [...leak.slice(0, -1), { id: 'm', date: '2026-11-12', time: '06:00', value: last + 0.4, quiet: true }];
  a = analyseReadings(ok, water);
  al = findAlerts(water, a, dailySeries(a.intervals)).alerts;
  assert.deepEqual(al.map((x) => x.kind), ['leak-ok']);
});

test('typos and stale readings produce alerts', () => {
  const rs = build(Array(10).fill(5));
  rs[4].value += 1000;
  const a = analyseReadings(rs, elec);
  const kinds = findAlerts(elec, a, dailySeries(a.intervals), { today: '2026-11-30' }).alerts.map((x) => x.kind);
  assert.deepEqual(kinds.sort(), ['stale', 'typo']);
});

test('quantities are shown in friendly units', () => {
  assert.equal(fmtQty(0.6194, water, true), '619 L/day');
  assert.equal(fmtQty(0.05, water), '50 L');
  assert.equal(fmtQty(27.31, water), '27.3 kL');
  assert.equal(fmtQty(336.4, elec), '336 kWh');
});
