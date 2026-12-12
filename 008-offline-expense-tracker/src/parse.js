// Quick entry: turn what people actually type ("250 chai", "uber 180 upi yesterday",
// "+45k salary", "₹1,200 groceries 3 dec") into a structured entry.

import { parseAmount, hasCurrencyMark } from './money.js';
import { addDays, weekday, splitISO, toISO, isValidDate, monthFromName, isISODate } from './dates.js';
import { guessCategory, categoryById, DEFAULT_CATEGORIES } from './categories.js';

const METHODS = {
  cash: 'Cash', upi: 'UPI', gpay: 'UPI', phonepe: 'UPI', paytm: 'UPI', bhim: 'UPI',
  card: 'Card', credit: 'Card', debit: 'Card', cc: 'Card', netbanking: 'Bank', neft: 'Bank', imps: 'Bank', bank: 'Bank',
};
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const CURRENCY_WORD = /^(?:₹|rs\.?|inr|rupees?)$/i;

/**
 * @param {string} text
 * @param {{ today: string, learned?: Record<string,string>, categories?: object[] }} opts
 * @returns {{ ok: true, entry: object, notes: string[] } | { ok: false, error: string }}
 */
export function parseQuickEntry(text, { today, learned = {}, categories = DEFAULT_CATEGORIES } = {}) {
  if (!isISODate(today)) throw new Error('parseQuickEntry needs opts.today as YYYY-MM-DD');
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, error: 'Type an amount and what it was for, e.g. "250 chai".' };

  let tokens = raw.split(/\s+/);
  const used = new Array(tokens.length).fill(false);
  const notes = [];

  // 1. Dates: today / yesterday / weekday / "3 dec" / "dec 3" / "3/12" / "3-12-2026".
  let date = null;
  for (let i = 0; i < tokens.length && !date; i++) {
    const t = tokens[i].toLowerCase().replace(/[,.]$/, '');
    if (t === 'today') { date = today; used[i] = true; }
    else if (t === 'yesterday' || t === 'ytd' || t === 'yday') { date = addDays(today, -1); used[i] = true; }
    else if (t.length >= 3 && WEEKDAYS.some((w) => fullWeekday(w).startsWith(t))) {
      const target = WEEKDAYS.findIndex((w) => fullWeekday(w).startsWith(t));
      let back = (weekday(today) - target + 7) % 7;
      if (back === 0) back = 7; // "mon" said on a Monday means last Monday; use "today" for today
      date = addDays(today, -back); used[i] = true;
      if (i > 0 && /^(last|on)$/i.test(tokens[i - 1])) used[i - 1] = true;
    } else if (/^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$/.test(t)) {
      const [d, m, y] = t.split(/[/-]/).map(Number);
      date = resolveDayMonth(d, m, y, today); if (date) used[i] = true;
    } else if (monthFromName(t)) {
      const m = monthFromName(t);
      const prev = i > 0 && !used[i - 1] ? tokens[i - 1].replace(/(st|nd|rd|th)$/i, '') : '';
      const next = i + 1 < tokens.length ? tokens[i + 1].replace(/(st|nd|rd|th)?,?$/i, '') : '';
      if (/^\d{1,2}$/.test(prev) && (date = resolveDayMonth(+prev, m, undefined, today))) { used[i] = used[i - 1] = true; }
      else if (/^\d{1,2}$/.test(next) && (date = resolveDayMonth(+next, m, undefined, today))) { used[i] = used[i + 1] = true; }
    }
  }
  if (date && date > today) notes.push('Date is in the future.');

  // 2. Payment method.
  let method = '';
  tokens.forEach((t, i) => {
    const k = t.toLowerCase().replace(/[^a-z]/g, '');
    if (!used[i] && !method && METHODS[k]) {
      method = METHODS[k]; used[i] = true;
      if (i > 0 && /^(via|by|through|using)$/i.test(tokens[i - 1])) used[i - 1] = true;
    }
  });

  // 3. Amount: a currency-marked number wins, otherwise the largest number
  //    ("2 coffees 180" -> 180, the 2 stays in the note).
  let sign = 0;
  const candidates = [];
  tokens.forEach((t, i) => {
    if (used[i]) return;
    let s = t;
    let sg = 0;
    if (/^[+-]/.test(s)) { sg = s[0] === '+' ? 1 : -1; s = s.slice(1); }
    let marked = hasCurrencyMark(s);
    if (!marked && i > 0 && CURRENCY_WORD.test(tokens[i - 1]) && !used[i - 1]) marked = true;
    if (!marked && i + 1 < tokens.length && /^(?:rs\.?|rupees?|\/-)$/i.test(tokens[i + 1])) marked = true;
    const v = parseAmount(s);
    if (v !== null) candidates.push({ i, v, sg, marked });
  });
  if (!candidates.length) return { ok: false, error: 'No amount found. Include a number, e.g. "250 chai" or "chai ₹250".' };
  const pick = candidates.find((c) => c.marked) ?? candidates.reduce((a, b) => (b.v > a.v ? b : a));
  used[pick.i] = true;
  sign = pick.sg;
  for (const j of [pick.i - 1, pick.i + 1]) {
    if (j >= 0 && j < tokens.length && !used[j] && /^(?:₹|rs\.?|inr|rupees?|\/-)$/i.test(tokens[j])) used[j] = true;
  }

  const note = tokens.filter((_, i) => !used[i]).join(' ').replace(/^(on|for|at)\s+/i, '').trim();
  const guess = guessCategory(note, learned, categories);
  const cat = categoryById(guess.category, categories);
  let kind = cat.kind;
  let category = cat.id;
  if (sign === 1 && kind === 'expense') { kind = 'income'; category = 'income'; }
  if (sign === -1 && kind === 'income') { kind = 'expense'; category = 'other'; notes.push('Minus sign: recorded as an expense.'); }
  if (!note) notes.push('No description: filed under ' + categoryById(category, categories).name + '.');

  return {
    ok: true,
    entry: { date: date ?? today, amount: pick.v, kind, category, note, method },
    guess: { ...guess, category },
    notes,
  };
}

function fullWeekday(w) {
  return { sun: 'sunday', mon: 'monday', tue: 'tuesday', wed: 'wednesday', thu: 'thursday', fri: 'friday', sat: 'saturday' }[w];
}

/** Day-month without a year means the most recent such date on or before today. */
function resolveDayMonth(d, m, y, today) {
  const t = splitISO(today);
  if (y !== undefined) {
    const yy = y < 100 ? 2000 + y : y;
    return isValidDate(yy, m, d) ? toISO(yy, m, d) : null;
  }
  if (!isValidDate(t.y, m, d) && !isValidDate(t.y - 1, m, d)) return null;
  const thisYear = isValidDate(t.y, m, d) ? toISO(t.y, m, d) : null;
  if (thisYear && thisYear <= today) return thisYear;
  return isValidDate(t.y - 1, m, d) ? toISO(t.y - 1, m, d) : null;
}
