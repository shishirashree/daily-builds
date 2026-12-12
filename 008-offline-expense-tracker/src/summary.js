// Monthly summary: totals, per-category breakdown, budget status and a
// spending-pace projection so you see "on track to overshoot" mid-month,
// not when the month is already gone.

import { monthOf, daysInMonth, shiftMonth } from './dates.js';
import { DEFAULT_CATEGORIES } from './categories.js';

/**
 * @param {object[]} entries all entries
 * @param {string} month 'YYYY-MM'
 * @param {{ today: string, budgets?: Record<string, number>, categories?: object[] }} opts
 *   budgets: categoryId -> monthly limit in minor units; key 'total' for an overall limit.
 */
export function summarizeMonth(entries, month, { today, budgets = {}, categories = DEFAULT_CATEGORIES } = {}) {
  const [y, m] = month.split('-').map(Number);
  const dim = daysInMonth(y, m);
  const thisMonth = monthOf(today);
  const elapsed = month < thisMonth ? dim : month > thisMonth ? 0 : Number(today.slice(8, 10));

  const inMonth = entries.filter((e) => monthOf(e.date) === month);
  const prevMonth = shiftMonth(month, -1);
  const prevByCat = new Map();
  for (const e of entries) {
    if (e.kind === 'expense' && monthOf(e.date) === prevMonth) prevByCat.set(e.category, (prevByCat.get(e.category) ?? 0) + e.amount);
  }

  let expense = 0;
  let income = 0;
  const byCat = new Map();
  const byDay = new Array(dim).fill(0);
  const byMethod = {};
  for (const e of inMonth) {
    if (e.kind === 'income') { income += e.amount; continue; }
    expense += e.amount;
    byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
    byDay[Number(e.date.slice(8, 10)) - 1] += e.amount;
    const meth = e.method || 'Unspecified';
    byMethod[meth] = (byMethod[meth] ?? 0) + e.amount;
  }

  // Linear pace for day-to-day spending. Fixed costs (rent, bills) are paid once,
  // so projecting them forward would make every month look like a disaster on day 2.
  const project = (spent) => (elapsed === 0 || elapsed >= dim ? spent : Math.round((spent / elapsed) * dim));
  const fixedIds = new Set(categories.filter((c) => c.fixed).map((c) => c.id));
  let fixedSpent = 0;
  for (const [id, v] of byCat) if (fixedIds.has(id)) fixedSpent += v;
  const status = (spent, projected, budget) => {
    if (!budget) return 'none';
    if (spent > budget) return 'over';
    if (elapsed < dim && elapsed >= 5 && projected > budget) return 'at-risk';
    return 'ok';
  };

  const expenseCats = categories.filter((c) => c.kind === 'expense');
  const rows = expenseCats
    .map((c) => {
      const spent = byCat.get(c.id) ?? 0;
      const budget = budgets[c.id] ?? 0;
      const projected = c.fixed ? spent : project(spent);
      return {
        id: c.id, name: c.name, color: c.color, spent, budget, projected,
        share: expense ? spent / expense : 0,
        previous: prevByCat.get(c.id) ?? 0,
        left: budget ? budget - spent : null,
        status: status(spent, projected, budget),
      };
    })
    .filter((r) => r.spent > 0 || r.budget > 0)
    .sort((a, b) => b.spent - a.spent || b.budget - a.budget);

  const projectedExpense = fixedSpent + project(expense - fixedSpent);
  const totalBudget = budgets.total ?? 0;
  const daysLeft = dim - elapsed;
  const alerts = [];
  for (const r of rows) {
    if (r.status === 'over') alerts.push({ level: 'over', category: r.id, text: `${r.name}: over budget by`, amount: r.spent - r.budget });
    else if (r.status === 'at-risk') alerts.push({ level: 'at-risk', category: r.id, text: `${r.name}: at this pace you'll overshoot by`, amount: r.projected - r.budget });
  }
  const totalStatus = status(expense, projectedExpense, totalBudget);
  if (totalStatus === 'over') alerts.unshift({ level: 'over', category: 'total', text: 'Monthly budget exceeded by', amount: expense - totalBudget });
  else if (totalStatus === 'at-risk') alerts.unshift({ level: 'at-risk', category: 'total', text: "At this pace you'll overshoot the monthly budget by", amount: projectedExpense - totalBudget });

  return {
    month, daysInMonth: dim, elapsed, daysLeft,
    expense, income, net: income - expense,
    count: inMonth.length,
    avgPerDay: elapsed ? Math.round(expense / elapsed) : 0,
    projectedExpense,
    totalBudget, totalStatus,
    // What you can spend per remaining day and still land on budget.
    dailyAllowance: totalBudget && daysLeft > 0 ? Math.max(0, Math.floor((totalBudget - expense) / daysLeft)) : null,
    categories: rows,
    byDay, byMethod, alerts,
  };
}

/** Entries of a month grouped by date, newest first, with a per-day expense total. */
export function groupByDay(entries, month) {
  const map = new Map();
  for (const e of entries) {
    if (monthOf(e.date) !== month) continue;
    if (!map.has(e.date)) map.set(e.date, []);
    map.get(e.date).push(e);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => ({
      date,
      entries: list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
      spent: list.filter((e) => e.kind === 'expense').reduce((s, e) => s + e.amount, 0),
    }));
}
