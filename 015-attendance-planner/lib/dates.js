// Calendar dates as whole day numbers (days since 1970-01-01, UTC), so date
// arithmetic never trips over time zones or daylight saving.
const MS_PER_DAY = 86400000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fromParts(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31)
        return null;
    const t = Date.UTC(y, m - 1, d);
    const back = new Date(t);
    // Reject 31 Feb and friends, which Date.UTC silently rolls over.
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d)
        return null;
    return Math.round(t / MS_PER_DAY);
}
/** Accepts 2027-01-26, 26/01/2027, 26-01-2027 and 26.01.2027 (day first, as written in India and the UK). */
export function parseDate(text) {
    const s = text.trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m)
        return fromParts(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (m)
        return fromParts(+m[3], +m[2], +m[1]);
    return null;
}
export function isoDate(day) {
    return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}
/** 0 = Sunday ... 6 = Saturday */
export function weekday(day) {
    return (((day + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
}
/** Which occurrence of its weekday this date is within the month: 1st, 2nd ... 5th. */
export function weekOfMonth(day) {
    return Math.ceil(new Date(day * MS_PER_DAY).getUTCDate() / 7);
}
/** "Mon 4 Jan" */
export function prettyDate(day) {
    const d = new Date(day * MS_PER_DAY);
    return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
export function weekdayName(index) {
    return WEEKDAYS[index];
}
export function todayDay(now = new Date()) {
    return fromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
