// Slab tariffs and billing-cycle projection.
//
// Most Indian electricity and water boards bill in slabs: the first 100 units
// at one rate, the next 100 at a higher one, and so on ("telescopic"). Some
// bill ALL units at the rate of the highest slab reached ("whole"), where one
// unit over a boundary can raise the whole bill. Either way, knowing mid-cycle
// that you're about to cross a slab is worth money.
import { DAY, isoDay, prettyDay } from './dates.js';
import { usageBetween } from './usage.js';

/**
 * Parse slab lines: "100 3.50" / "200 4.95" / "* 7.10" ("upto rate", * = above).
 * Separators may be spaces, ':', '@' or '='. Throws with the line number.
 */
export function parseSlabs(text) {
  const slabs = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const m = line.match(/^(\*|above|rest|\d+(?:\.\d+)?)\s*(?:units?)?\s*[:@=\s]\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)$/i);
    if (!m) throw new Error(`Slab line ${i + 1} "${line}": write "up-to rate", e.g. "100 3.50" or "* 7.10"`);
    const upTo = /^\d/.test(m[1]) ? Number(m[1]) : null;
    const prev = slabs.at(-1);
    if (prev && prev.upTo === null) throw new Error(`Slab line ${i + 1}: nothing can come after the "*" (above) slab`);
    if (prev && upTo !== null && upTo <= prev.upTo) throw new Error(`Slab line ${i + 1}: ${upTo} must be more than the previous limit ${prev.upTo}`);
    if (upTo === 0) throw new Error(`Slab line ${i + 1}: the limit must be more than 0`);
    slabs.push({ upTo, rate: Number(m[2]) });
  });
  if (!slabs.length) throw new Error('Add at least one slab, e.g. "* 6.50" for a single flat rate');
  return slabs;
}

export const slabsToText = (slabs) => slabs.map((s) => `${s.upTo ?? '*'} ${s.rate}`).join('\n');

/** Bill for `units` under tariff {slabs, fixed, mode: 'telescopic'|'whole'}. */
export function billFor(units, tariff) {
  const { slabs, fixed = 0, mode = 'telescopic' } = tariff;
  const u = Math.max(0, units);
  const lines = [];
  let from = 0;
  if (mode === 'whole') {
    const s = slabs.find((s) => s.upTo === null || u <= s.upTo) ?? slabs.at(-1);
    lines.push({ from: 0, to: u, units: u, rate: s.rate, amount: u * s.rate });
  } else {
    for (const s of slabs) {
      const top = s.upTo === null ? Infinity : s.upTo;
      const n = Math.min(u, top) - from;
      if (n <= 0) break;
      lines.push({ from, to: from + n, units: n, rate: s.rate, amount: n * s.rate });
      from = top;
    }
    // A last finite slab with no "*" line still bills the excess at its rate.
    const lastTop = slabs.at(-1).upTo;
    if (lastTop !== null && u > lastTop) lines.push({ from: lastTop, to: u, units: u - lastTop, rate: slabs.at(-1).rate, amount: (u - lastTop) * slabs.at(-1).rate });
  }
  const energy = lines.reduce((s, l) => s + l.amount, 0);
  return { energy: money(energy), fixed, total: money(energy + fixed), lines };
}

/** The next slab boundary above `units`, or null if already in the top slab. */
export function nextSlab(units, tariff) {
  const i = tariff.slabs.findIndex((s) => s.upTo !== null && units < s.upTo);
  if (i < 0 || i === tariff.slabs.length - 1) return null;
  return { boundary: tariff.slabs[i].upTo, unitsLeft: tariff.slabs[i].upTo - units, rate: tariff.slabs[i].rate, nextRate: tariff.slabs[i + 1].rate };
}

/**
 * The billing cycle containing `ms`. Cycles start on `startDay` (1–28) of every
 * `months`-th month counted from `anchorMonth` (1–12, default January).
 */
export function cycleBounds(ms, { startDay = 1, months = 1, anchorMonth = 1 } = {}) {
  const d = new Date(ms);
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (d.getUTCDate() < startDay) m -= 1;
  m -= ((m - (anchorMonth - 1)) % months + months) % months;
  const start = Date.UTC(y, m, startDay);
  const end = Date.UTC(y, m + months, startDay);
  return { start, end };
}

/**
 * Where this billing cycle is heading.
 * @param intervals usage intervals from analyseReadings
 * @param meter {tariff:{slabs,fixed,mode}, cycle:{startDay,months,anchorMonth}}
 * @param asOf ms: usually the time of the latest reading
 */
export function cycleReport(intervals, meter, asOf, { paceDays = 14 } = {}) {
  const { start, end } = cycleBounds(asOf, meter.cycle);
  const now = Math.min(asOf, end);
  const soFar = usageBetween(intervals, start, now);
  const pace = usageBetween(intervals, Math.max(now - paceDays * DAY, intervals[0]?.t0 ?? now), now);
  const ratePerDay = pace.coveredDays > 0 ? pace.usage / pace.coveredDays : 0;
  const daysLeft = (end - now) / DAY;
  // Days in the cycle before the first reading are unknown; fill them at pace.
  const missing = Math.max(0, (now - start) / DAY - soFar.coveredDays);
  const used = soFar.usage + missing * ratePerDay;
  const projected = used + ratePerDay * daysLeft;
  const tariff = meter.tariff;
  const out = {
    start, end, startIso: isoDay(start), endIso: isoDay(end - DAY),
    daysElapsed: (now - start) / DAY, daysLeft, estimatedDays: missing,
    used, ratePerDay, projected,
    billSoFar: tariff ? billFor(used, tariff) : null,
    projectedBill: tariff ? billFor(projected, tariff) : null,
    slab: null,
  };
  if (tariff) {
    // Every slab boundary the projection runs through, with the day it's reached.
    const crossings = tariff.slabs
      .filter((sl) => sl.upTo !== null && sl.upTo > used && sl.upTo < projected)
      .map((sl) => {
        const at = ratePerDay > 0 ? now + ((sl.upTo - used) / ratePerDay) * DAY : null;
        return { boundary: sl.upTo, at, day: at ? prettyDay(at) : null };
      });
    const next = nextSlab(used, tariff);
    // The most useful target: the highest boundary you can still stay under.
    const target = crossings.at(-1);
    out.slab = {
      current: next ? next.rate : tariff.slabs.at(-1).rate,
      next, crossings,
      target: target ? {
        boundary: target.boundary,
        perDay: daysLeft > 0 ? (target.boundary - used) / daysLeft : 0,
        saving: money(billFor(projected, tariff).total - billFor(target.boundary, tariff).total),
      } : null,
      jumpAtNext: next ? money(billFor(next.boundary + 1, tariff).total - billFor(next.boundary, tariff).total) : 0,
    };
  }
  return out;
}

export const money = (x) => Math.round(x * 100) / 100;
export const fmtMoney = (x) => '₹' + money(x).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
