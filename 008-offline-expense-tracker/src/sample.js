// SAMPLE DATA ONLY: a made-up student/young-professional month shown on first
// open so the screen isn't empty. It is never saved; adding your first entry
// replaces it.

import { monthOf, shiftMonth, daysInMonth, toISO } from './dates.js';

const DAILY = [
  ['chai', 2000, 'food', 'Cash'], ['metro', 4000, 'transport', 'Card'], ['canteen lunch', 9000, 'food', 'UPI'],
  ['auto', 6000, 'transport', 'UPI'], ['milk', 3200, 'groceries', 'UPI'], ['samosa', 3000, 'food', 'Cash'],
];
const MONTHLY = [
  [1, 'salary', 3800000, 'salary', 'income', 'Bank'],
  [2, 'rent', 1200000, 'rent', 'expense', 'Bank'],
  [3, 'jio recharge', 29900, 'bills', 'expense', 'UPI'],
  [5, 'electricity bill', 84000, 'bills', 'expense', 'UPI'],
  [6, 'bigbasket groceries', 214000, 'groceries', 'expense', 'Card'],
  [8, 'netflix', 19900, 'fun', 'expense', 'Card'],
  [9, 'haircut', 25000, 'personal', 'expense', 'Cash'],
  [11, 'swiggy dinner', 48000, 'food', 'expense', 'UPI'],
  [13, 'myntra shoes', 249900, 'shopping', 'expense', 'Card'],
  [14, 'medicines', 36000, 'health', 'expense', 'UPI'],
  [16, 'movie pvr', 62000, 'fun', 'expense', 'UPI'],
  [18, 'books', 75000, 'education', 'expense', 'UPI'],
  [20, 'zepto groceries', 128000, 'groceries', 'expense', 'UPI'],
  [22, 'amazon cashback', 15000, 'refund', 'income', 'UPI'],
  [23, 'uber to airport', 72000, 'transport', 'expense', 'UPI'],
  [25, 'birthday gift', 150000, 'family', 'expense', 'Card'],
  [27, 'wifi', 70800, 'bills', 'expense', 'UPI'],
];

export const SAMPLE_BUDGETS = { total: 2500000, food: 400000, transport: 300000, shopping: 200000, groceries: 450000, fun: 100000 };

export function sampleEntries(today) {
  const out = [];
  const months = [shiftMonth(monthOf(today), -1), monthOf(today)];
  let n = 0;
  for (const month of months) {
    const [y, m] = month.split('-').map(Number);
    const last = month === monthOf(today) ? Number(today.slice(8, 10)) : daysInMonth(y, m);
    // The current month runs a little hot on food so the pace warning has something to say.
    const extra = month === monthOf(today) ? 1 : 0;
    for (let d = 1; d <= last; d++) {
      const date = toISO(y, m, d);
      for (let k = 0; k < DAILY.length; k++) {
        if ((d * 7 + k * 3 + m) % 5 < 2 + extra * (k === 2 ? 2 : 0)) {
          const [note, amount, category, method] = DAILY[k];
          out.push({ id: `sample-${n++}`, date, amount: amount + ((d + k) % 3) * 500, kind: 'expense', category, note, method, createdAt: n });
        }
      }
      for (const [day, note, amount, category, kind, method] of MONTHLY) {
        if (day === d) out.push({ id: `sample-${n++}`, date, amount, kind, category, note, method, createdAt: n });
      }
    }
  }
  return out;
}
