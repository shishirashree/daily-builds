// Calendar-date helpers. Dates are plain 'YYYY-MM-DD' strings in the user's
// local calendar so an entry made at 11:30 pm never drifts to another day.

const pad = (n) => String(n).padStart(2, '0');

export function toISO(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function localToday(now = new Date()) {
  return toISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function splitISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

export function isValidDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

export function isISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = splitISO(s);
  return isValidDate(y, m, d);
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(iso, n) {
  const { y, m, d } = splitISO(iso);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return toISO(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(iso) {
  const { y, m, d } = splitISO(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function monthOf(iso) {
  return iso.slice(0, 7);
}

export function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function monthFromName(word) {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return 0;
  const i = MONTHS.findIndex((m) => w.startsWith(m) && (w.length === 3 || fullMonth(m).startsWith(w) || w === 'sept'));
  return i + 1;
}

function fullMonth(m) {
  return {
    jan: 'january', feb: 'february', mar: 'march', apr: 'april', may: 'may', jun: 'june',
    jul: 'july', aug: 'august', sep: 'september', oct: 'october', nov: 'november', dec: 'december',
  }[m];
}

/**
 * Parse the date formats people actually have in spreadsheets and bank exports.
 * Day-first for slashes and dashes (Indian / European convention).
 * Returns an ISO string or null.
 */
export function parseFlexibleDate(text) {
  const s = String(text ?? '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) {
    return checked(+m[1], +m[2], +m[3]);
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    return checked(fullYear(+m[3]), +m[2], +m[1]);
  }
  if ((m = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{2}|\d{4})$/))) {
    return checked(fullYear(+m[3]), monthFromName(m[2]), +m[1]);
  }
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    return checked(+m[3], monthFromName(m[1]), +m[2]);
  }
  return null;
}

function fullYear(y) {
  return y < 100 ? 2000 + y : y;
}

function checked(y, m, d) {
  return isValidDate(y, m, d) ? toISO(y, m, d) : null;
}
