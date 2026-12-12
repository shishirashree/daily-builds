import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toCSV, parseCSV, importCSV, mergeEntries, makeBackup, readBackup } from '../src/csv.js';
import { parseAmount, formatMoney, toDecimalString } from '../src/money.js';
import { parseFlexibleDate } from '../src/dates.js';

const sample = [
  { date: '2026-12-02', amount: 25050, kind: 'expense', category: 'food', note: 'chai, "special"', method: 'Cash', createdAt: 2 },
  { date: '2026-12-01', amount: 4500000, kind: 'income', category: 'salary', note: 'Dec salary', method: 'Bank', createdAt: 1 },
  { date: '2026-12-03', amount: 9900, kind: 'expense', category: 'other', note: '=HYPERLINK("http://x")', method: '', createdAt: 3 },
];

test('money parsing and formatting', () => {
  assert.equal(parseAmount('12,34,567.8'), 123456780);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount('-5'), null);
  assert.equal(toDecimalString(5), '0.05');
  assert.equal(formatMoney(123456700), '₹12,34,567');
  assert.equal(formatMoney(25050), '₹250.50');
  assert.equal(formatMoney(1000, 'USD'), '$10');
});

test('flexible dates are day-first and validated', () => {
  assert.equal(parseFlexibleDate('03/12/2026'), '2026-12-03');
  assert.equal(parseFlexibleDate('3-12-26'), '2026-12-03');
  assert.equal(parseFlexibleDate('03 Dec 2026'), '2026-12-03');
  assert.equal(parseFlexibleDate('Dec 3, 2026'), '2026-12-03');
  assert.equal(parseFlexibleDate('2026-12-03T10:00:00Z'), '2026-12-03');
  assert.equal(parseFlexibleDate('31/02/2026'), null);
  assert.equal(parseFlexibleDate('soon'), null);
});

test('export is sorted, quoted and safe from formula injection', () => {
  const csv = toCSV(sample);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'Date,Type,Amount,Category,Note,Method');
  assert.equal(lines[1], '2026-12-01,Income,45000.00,Salary,Dec salary,Bank');
  assert.equal(lines[2], '2026-12-02,Expense,250.50,Food & dining,"chai, ""special""",Cash');
  assert.ok(lines[3].includes(`"'=HYPERLINK(""http://x"")"`));
});

test('round trip: export then import gives the same entries', () => {
  const { entries, errors } = importCSV(toCSV(sample));
  assert.deepEqual(errors, []);
  const strip = (list) => list.map(({ date, amount, kind, category, note, method }) => ({ date, amount, kind, category, note, method })).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(strip(entries), strip(sample));
});

test('parseCSV handles BOM, semicolons, embedded newlines, unclosed quotes', () => {
  assert.deepEqual(parseCSV('﻿a;b\n1;"x\ny"\n\n'), [['a', 'b'], ['1', 'x\ny']]);
  assert.throws(() => parseCSV('a,"b\n1,2'), /unclosed/);
});

test('bank-style export with Debit/Credit columns and narration', () => {
  const text = readFileSync(new URL('../samples/bank-statement-sample.csv', import.meta.url), 'utf8');
  const { entries, errors, skippedRows } = importCSV(text);
  assert.equal(skippedRows, 1);
  assert.match(errors[0], /Row 7/);
  assert.equal(entries.length, 5);
  assert.deepEqual(entries[0], { date: '2026-12-01', amount: 4200000, kind: 'income', category: 'salary', note: 'NEFT SALARY ACME TECH', method: '' });
  assert.equal(entries[1].category, 'food');
  assert.equal(entries[1].amount, 34500);
  assert.equal(entries[2].kind, 'expense');
  assert.equal(entries[2].category, 'transport');
  assert.equal(entries[4].category, 'refund');
});

test('signed single amount column and missing columns', () => {
  const r = importCSV('when,what,amount\n2026-12-05,uber,-180\n2026-12-06,client payment,5000\n');
  assert.equal(r.entries[0].kind, 'expense');
  assert.equal(r.entries[1].kind, 'income');
  assert.equal(r.entries[1].category, 'income');
  assert.match(importCSV('foo,bar\n1,2').errors.join(' '), /No date column/);
  assert.match(importCSV('').errors[0], /no data rows/);
});

test('merge skips what is already there but keeps genuine repeats', () => {
  const chai = { date: '2026-12-02', amount: 2000, kind: 'expense', note: 'Chai' };
  const { added, duplicates } = mergeEntries([chai], [{ ...chai, note: 'chai ' }, { ...chai }, { ...chai, amount: 2500 }]);
  assert.equal(duplicates, 1);
  assert.equal(added.length, 2);
});

test('backup round trip and validation', () => {
  const text = makeBackup({ entries: sample, budgets: { food: 100, bad: -1 }, learned: { chai: 'food' }, settings: { currency: 'INR' } }, new Date('2026-12-12T00:00:00Z'));
  const back = readBackup(text);
  assert.equal(back.entries.length, 3);
  assert.deepEqual(back.budgets, { food: 100 });
  assert.equal(back.settings.currency, 'INR');
  assert.throws(() => readBackup('{'), /not JSON/);
  assert.throws(() => readBackup('{"app":"other","entries":[]}'), /Not a backup/);
  assert.throws(() => readBackup(JSON.stringify({ app: 'offline-expense-tracker', entries: [{ date: '2026-13-01', amount: 1, kind: 'expense' }] })), /entry 1/);
});
