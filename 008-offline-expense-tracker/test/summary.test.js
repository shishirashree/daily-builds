import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMonth, groupByDay } from '../src/summary.js';

const e = (date, amount, category = 'food', kind = 'expense', extra = {}) => ({ date, amount, category, kind, note: '', method: '', ...extra });

const entries = [
  e('2026-11-20', 50000, 'food'),
  e('2026-12-01', 4000000, 'salary', 'income'),
  e('2026-12-01', 1200000, 'rent'),
  e('2026-12-02', 30000, 'food', 'expense', { method: 'UPI' }),
  e('2026-12-10', 270000, 'food', 'expense', { method: 'Cash' }),
  e('2026-12-10', 10000, 'transport'),
  e('2027-01-01', 999, 'food'),
];

test('totals, net and per-day series for the current month', () => {
  const s = summarizeMonth(entries, '2026-12', { today: '2026-12-10' });
  assert.equal(s.expense, 1510000);
  assert.equal(s.income, 4000000);
  assert.equal(s.net, 2490000);
  assert.equal(s.count, 5);
  assert.equal(s.daysInMonth, 31);
  assert.equal(s.elapsed, 10);
  assert.equal(s.byDay[9], 280000);
  assert.equal(s.avgPerDay, 151000);
  assert.equal(s.projectedExpense, 1200000 + Math.round(310000 / 10 * 31), 'rent is fixed: not projected');
  assert.deepEqual(s.byMethod, { Unspecified: 1210000, UPI: 30000, Cash: 270000 });
});

test('categories sorted by spend with previous month for comparison', () => {
  const s = summarizeMonth(entries, '2026-12', { today: '2026-12-10' });
  assert.deepEqual(s.categories.map((c) => c.id), ['rent', 'food', 'transport']);
  const food = s.categories.find((c) => c.id === 'food');
  assert.equal(food.previous, 50000);
  assert.ok(Math.abs(s.categories.reduce((a, c) => a + c.share, 0) - 1) < 1e-9);
});

test('budget status: over, at-risk by pace, ok', () => {
  const budgets = { food: 250000, transport: 25000, rent: 1200000, total: 2000000, shopping: 100000 };
  const s = summarizeMonth(entries, '2026-12', { today: '2026-12-10', budgets });
  const by = Object.fromEntries(s.categories.map((c) => [c.id, c]));
  assert.equal(by.food.status, 'over');
  assert.equal(by.food.left, -50000);
  assert.equal(by.transport.status, 'at-risk', '100 in 10 days -> 310 projected > 250');
  assert.equal(by.rent.status, 'ok', 'rent is paid once: spent == budget is not over');
  assert.equal(by.shopping.spent, 0, 'budgeted categories show even with no spend');
  assert.equal(s.totalStatus, 'at-risk');
  assert.equal(s.alerts[0].category, 'total');
  assert.equal(s.dailyAllowance, Math.floor((2000000 - 1510000) / 21));
});

test('no pace warnings in the first few days, past months use actuals', () => {
  const early = summarizeMonth(entries, '2026-12', { today: '2026-12-02', budgets: { food: 310000 } });
  assert.equal(early.categories.find((c) => c.id === 'food').status, 'ok');
  const past = summarizeMonth(entries, '2026-11', { today: '2026-12-10', budgets: { food: 40000 } });
  assert.equal(past.elapsed, 30);
  assert.equal(past.projectedExpense, 50000);
  assert.equal(past.categories[0].status, 'over');
  assert.equal(past.dailyAllowance, null);
  const future = summarizeMonth(entries, '2027-01', { today: '2026-12-10' });
  assert.equal(future.avgPerDay, 0);
});

test('groupByDay newest day first, expense subtotal ignores income', () => {
  const g = groupByDay(entries, '2026-12');
  assert.deepEqual(g.map((d) => d.date), ['2026-12-10', '2026-12-02', '2026-12-01']);
  assert.equal(g[2].spent, 1200000);
});
