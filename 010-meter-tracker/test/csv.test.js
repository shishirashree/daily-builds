import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, toCSV, readingsFromCSV, guessKind } from '../src/csv.js';
import { makeMeter } from '../src/meters.js';
import { sampleData } from '../src/sample.js';
import { meterReport } from '../src/meters.js';

test('parseCSV handles quotes, CRLF and BOM', () => {
  assert.deepEqual(parseCSV('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
});

test('round trip keeps flags, times and notes', () => {
  const meters = [makeMeter('e', 'Main meter', 'electricity')];
  const readings = [
    { meter: 'e', date: '2026-12-01', time: '', value: 100, note: 'start, "new" flat' },
    { meter: 'e', date: '2026-12-02', time: '07:30', value: 0, replaced: true, quiet: true, note: '' },
  ];
  const back = readingsFromCSV(toCSV(readings, meters), meters, () => assert.fail('no new meter'));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.readings.map(({ meter, date, time, value, replaced, quiet, note }) => ({ meter, date, time, value, replaced, quiet, note })), [
    { meter: 'e', date: '2026-12-01', time: '', value: 100, replaced: false, quiet: false, note: 'start, "new" flat' },
    { meter: 'e', date: '2026-12-02', time: '07:30', value: 0, replaced: true, quiet: true, note: '' },
  ]);
});

test('bad rows are skipped with line numbers; unknown meters are created', () => {
  const csv = 'Meter,Date,Value\nKitchen water,03/12/2026,"1,284.5"\nKitchen water,2026-13-01,5\nGas,2026-12-01,abc\n';
  let n = 0;
  const r = readingsFromCSV(csv, [], (name, kind) => makeMeter(`m${++n}`, name, kind));
  assert.deepEqual(r.errors.map((e) => e.line), [3, 4]);
  assert.equal(r.readings[0].date, '2026-12-03');
  assert.equal(r.readings[0].value, 1284.5);
  assert.equal(r.newMeters[0].kind, 'water');
  assert.equal(r.newMeters[0].unit, 'kL');
});

test('missing columns and empty files are explained', () => {
  assert.match(readingsFromCSV('', [], makeMeter).errors[0].message, /empty/);
  assert.match(readingsFromCSV('a,b\n1,2', [], makeMeter).errors[0].message, /"date" and "value"/);
});

test('guessKind', () => {
  assert.equal(guessKind('Borewell water'), 'water');
  assert.equal(guessKind('PNG gas'), 'gas');
  assert.equal(guessKind('Flat 4B'), 'electricity');
});

test('the sample data shows the problems it was built to show', () => {
  const { meters, readings } = sampleData('2026-12-14');
  const [e, w] = meters.map((m) => meterReport(m, readings, { today: '2026-12-14' }));
  assert.deepEqual(e.alerts.map((a) => a.kind), ['sustained', 'typo']);
  assert.deepEqual(w.alerts.map((a) => a.kind).sort(), ['leak', 'sustained']);
  assert.ok(e.cycle.slab.crossings.length >= 1);
});
