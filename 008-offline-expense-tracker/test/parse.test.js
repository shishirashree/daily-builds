import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickEntry } from '../src/parse.js';

const today = '2026-12-12'; // a Saturday
const p = (t, o = {}) => parseQuickEntry(t, { today, ...o });

test('amount first or last, note and category guessed', () => {
  const a = p('250 chai');
  assert.equal(a.ok, true);
  assert.deepEqual(a.entry, { date: today, amount: 25000, kind: 'expense', category: 'food', note: 'chai', method: '' });
  const b = p('uber to office 180');
  assert.equal(b.entry.amount, 18000);
  assert.equal(b.entry.category, 'transport');
  assert.equal(b.entry.note, 'uber to office');
});

test('currency marks, commas, decimals and k', () => {
  assert.equal(p('₹1,200 groceries').entry.amount, 120000);
  assert.equal(p('rs 40 samosa').entry.amount, 4000);
  assert.equal(p('rs. 99.5 juice').entry.amount, 9950);
  assert.equal(p('rent 12,000/-').entry.amount, 1200000);
  assert.equal(p('1.5k shoes').entry.amount, 150000);
  assert.equal(p('rs 40 samosa').entry.note, 'samosa');
});

test('largest number wins unless one is marked as money', () => {
  const a = p('2 coffees 180');
  assert.equal(a.entry.amount, 18000);
  assert.equal(a.entry.note, '2 coffees');
  assert.equal(p('₹60 for 3 bananas').entry.amount, 6000);
});

test('relative and absolute dates', () => {
  assert.equal(p('yesterday 300 movie').entry.date, '2026-12-11');
  assert.equal(p('300 movie on mon').entry.date, '2026-12-07');
  assert.equal(p('300 movie sat').entry.date, '2026-12-05', 'weekday named on that weekday = last week');
  assert.equal(p('500 books 3 dec').entry.date, '2026-12-03');
  assert.equal(p('500 books dec 3rd').entry.date, '2026-12-03');
  assert.equal(p('500 books 3/12').entry.date, '2026-12-03', 'day-first');
  assert.equal(p('500 fees 25 dec').entry.date, '2025-12-25', 'no future dates without a year');
  assert.equal(p('500 fees 15/1/2027').entry.date, '2027-01-15');
  assert.equal(p('500 books 3 dec').entry.amount, 50000);
});

test('payment method words are pulled out of the note', () => {
  const a = p('450 swiggy via gpay');
  assert.equal(a.entry.method, 'UPI');
  assert.equal(a.entry.note, 'swiggy');
  assert.equal(p('cash 20 chai').entry.method, 'Cash');
  assert.equal(p('2000 petrol card').entry.method, 'Card');
});

test('income by category or plus sign', () => {
  const a = p('45000 salary');
  assert.equal(a.entry.kind, 'income');
  assert.equal(a.entry.category, 'salary');
  const b = p('+2000 from dad');
  assert.equal(b.entry.kind, 'income');
  assert.equal(b.entry.category, 'income');
  const c = p('-500 refund fee');
  assert.equal(c.entry.kind, 'expense');
});

test('learned words override keywords', () => {
  const a = p('120 chai', { learned: { chai: 'family' } });
  assert.equal(a.entry.category, 'family');
  assert.equal(a.guess.reason, 'learned');
});

test('errors are readable', () => {
  assert.equal(p('').ok, false);
  assert.match(p('chai with ravi').error, /No amount/);
  assert.match(p('0 chai').error, /No amount/);
  assert.throws(() => parseQuickEntry('5 tea', {}), /today/);
});

test('plain words are not mistaken for dates or methods', () => {
  const a = p('300 fries and coke');
  assert.equal(a.entry.date, today);
  assert.equal(a.entry.note, 'fries and coke');
  assert.equal(a.entry.method, '');
  assert.equal(p('may 5 lunch 200').entry.date, '2026-05-05');
});
