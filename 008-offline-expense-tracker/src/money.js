// Money is stored as integer minor units (paise / cents) so totals never
// pick up floating-point dust like 0.30000000000000004.

const AMOUNT_RE = /^(?:₹|rs\.?|inr|\$|€|£)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)?(?:\.(\d{1,2}))?(k)?$/i;

/** "1,250.50" -> 125050, "1.5k" -> 150000, "₹40" -> 4000. Returns null if not an amount. */
export function parseAmount(text) {
  const s = String(text ?? '').trim().replace(/\/-$/, '');
  if (!s) return null;
  const m = s.match(AMOUNT_RE);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const whole = Number((m[1] ?? '0').replace(/,/g, ''));
  const frac = m[2] ? Number(m[2].padEnd(2, '0')) : 0;
  let minor = whole * 100 + frac;
  if (m[3]) minor *= 1000;
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

export function hasCurrencyMark(text) {
  return /^(?:₹|rs\.?|inr|\$|€|£)|\/-$/i.test(String(text).trim());
}

const formatters = new Map();

export function formatMoney(minor, currency = 'INR', { compact = false } = {}) {
  const key = currency + compact;
  if (!formatters.has(key)) {
    const locale = currency === 'INR' ? 'en-IN' : undefined;
    formatters.set(key, new Intl.NumberFormat(locale, {
      style: 'currency', currency,
      minimumFractionDigits: compact ? 0 : undefined,
      maximumFractionDigits: compact ? 0 : 2,
    }));
  }
  const value = minor / 100;
  const f = formatters.get(key);
  // Drop ".00" for whole amounts: "₹250" reads faster than "₹250.00".
  if (!compact && Number.isInteger(value)) {
    return f.formatToParts(value).filter((p) => p.type !== 'decimal' && p.type !== 'fraction').map((p) => p.value).join('');
  }
  return f.format(value);
}

/** 125050 -> "1250.50" (spreadsheet-friendly, no grouping, no symbol). */
export function toDecimalString(minor) {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
