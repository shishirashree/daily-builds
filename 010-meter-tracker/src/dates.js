// Time helpers. Wall-clock times are stored as "UTC" milliseconds so that day
// arithmetic never shifts across daylight-saving changes or time zones.
export const DAY = 86400000;

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const DMY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const HM = /^(\d{1,2}):(\d{2})$/;

/** Parse "2026-12-03" or "03/12/2026" (+ optional "HH:MM") to ms. Throws on bad input. */
export function parseWhen(date, time = '') {
  const d = String(date ?? '').trim();
  let y, m, day;
  let mt = d.match(ISO);
  if (mt) [, y, m, day] = mt.map(Number);
  else if ((mt = d.match(DMY))) [, day, m, y] = mt.map(Number);
  else throw new Error(`"${d}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`);
  const t = String(time ?? '').trim();
  let hh = 0, mm = 0;
  if (t) {
    const tm = t.match(HM);
    if (!tm) throw new Error(`"${t}" is not a time (use HH:MM, 24-hour)`);
    hh = Number(tm[1]); mm = Number(tm[2]);
    if (hh > 23 || mm > 59) throw new Error(`"${t}" is not a valid time`);
  }
  const ms = Date.UTC(y, m - 1, day, hh, mm);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== day) {
    throw new Error(`"${d}" is not a real calendar date`);
  }
  return ms;
}

export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
export const dayStart = (ms) => Math.floor(ms / DAY) * DAY;
export const addDays = (iso, n) => isoDay(parseWhen(iso) + n * DAY);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "14 Dec" or "14 Dec 2026" */
export function prettyDay(ms, withYear = false) {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${withYear ? ' ' + d.getUTCFullYear() : ''}`;
}

/** Today's local calendar date as YYYY-MM-DD (browser/Node local time zone). */
export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
