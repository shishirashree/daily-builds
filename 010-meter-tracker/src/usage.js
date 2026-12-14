// Spread interval usage over calendar days, find each day's "normal", and
// raise alerts for spikes, sustained rises (leaks / appliances left on),
// failed no-use checks, typos and stale readings.
import { DAY, isoDay, dayStart, parseWhen, prettyDay } from './dates.js';
import { round } from './readings.js';

/** Usage between times a and b, assuming even use within each interval. */
export function usageBetween(intervals, a, b) {
  let total = 0, covered = 0;
  for (const iv of intervals) {
    const lo = Math.max(a, iv.t0), hi = Math.min(b, iv.t1);
    if (hi <= lo) continue;
    total += iv.usage * (hi - lo) / (iv.t1 - iv.t0);
    covered += hi - lo;
  }
  return { usage: total, coveredDays: covered / DAY };
}

/** {"2026-12-01": 7.2, ...} for every day fully or partly covered by readings. */
export function dailySeries(intervals) {
  const out = {};
  for (const iv of intervals) {
    for (let d = dayStart(iv.t0); d < iv.t1; d += DAY) {
      const lo = Math.max(d, iv.t0), hi = Math.min(d + DAY, iv.t1);
      if (hi <= lo) continue;
      const key = isoDay(d);
      out[key] = (out[key] ?? 0) + iv.rate * (hi - lo) / DAY;
    }
  }
  // Only days fully covered are reliable; partial edge days are scaled up.
  const cov = {};
  for (const iv of intervals) {
    for (let d = dayStart(iv.t0); d < iv.t1; d += DAY) {
      const lo = Math.max(d, iv.t0), hi = Math.min(d + DAY, iv.t1);
      if (hi > lo) cov[isoDay(d)] = (cov[isoDay(d)] ?? 0) + (hi - lo) / DAY;
    }
  }
  for (const k of Object.keys(out)) {
    if (cov[k] < 0.999) { if (cov[k] >= 0.5) out[k] /= cov[k]; else delete out[k]; }
    else out[k] = round(out[k], 4);
  }
  return out;
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median daily use in the `window` days before `iso` (needs `minDays` of data). */
export function baselineBefore(daily, iso, window = 28, minDays = 7) {
  const end = parseWhen(iso), vals = [];
  for (let d = end - window * DAY; d < end; d += DAY) {
    const v = daily[isoDay(d)];
    if (v !== undefined) vals.push(v);
  }
  return vals.length >= minDays ? median(vals) : null;
}

const DEFAULT_MIN_DELTA = { electricity: 1, water: 0.05, gas: 0.1 };
const CAUSES = {
  electricity: 'Check for something left running: geyser, water pump, AC/heater, an iron, or a faulty fridge or geyser thermostat.',
  water: 'A constant leak looks exactly like this: a running toilet flush, dripping tap, overflowing overhead tank or a hidden pipe leak.',
  gas: 'Check burner knobs, the geyser pilot and pipe joints (soap-water test).',
};

/** Usage display unit: water in kL/m³ is easier to read per day in litres. */
export function displayUnit(meter) {
  if (meter.kind === 'water' && /^(kl|m3|m³)$/i.test(meter.unit ?? '')) return { unit: 'L', factor: 1000 };
  return { unit: meter.unit || 'units', factor: 1 };
}
export function fmtQty(x, meter, perDay = false) {
  const small = displayUnit(meter);
  const { unit, factor } = perDay || (small.factor > 1 && Math.abs(x) < 1) ? small : { unit: meter.unit || 'units', factor: 1 };
  const v = x * factor, dp = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${v.toLocaleString('en-IN', { maximumFractionDigits: dp, minimumFractionDigits: 0 })} ${unit}${perDay ? '/day' : ''}`;
}

/**
 * @returns {alerts:[{level, kind, title, detail, t}], spikes:[interval+baseline]}
 * level: 'danger' | 'warn' | 'info' | 'ok'
 */
export function findAlerts(meter, analysis, daily, { today, recentDays = 45, staleDays = 7 } = {}) {
  const { intervals, issues } = analysis;
  const minDelta = meter.minDelta ?? DEFAULT_MIN_DELTA[meter.kind] ?? 0;
  const alerts = [], spikes = [];
  const todayMs = today ? parseWhen(today) : (intervals.at(-1)?.t1 ?? 0);
  const last = analysis.points.filter((p) => p.status === 'ok').at(-1);
  const recentFrom = (last?.t ?? todayMs) - recentDays * DAY;

  // Sustained rise: the latest readings all well above normal for 3+ days.
  let run = null;
  for (let k = intervals.length - 1; k >= 0; k--) {
    const base = baselineBefore(daily, isoDay(intervals[k].t0));
    if (base === null) break;
    const tail = intervals.slice(k).filter((iv) => !iv.quiet);
    if (!tail.length || !tail.every((iv) => iv.rate > Math.max(base * 1.3, base + minDelta / 2))) break;
    run = { k, base, tail };
  }
  let runFrom = Infinity;
  if (run) {
    const days = run.tail.reduce((s, iv) => s + iv.days, 0);
    if (days >= 3 && run.tail.length >= 2) {
      runFrom = intervals[run.k].t0;
      const extra = run.tail.reduce((s, iv) => s + (iv.rate - run.base) * iv.days, 0);
      const rate = run.tail.reduce((s, iv) => s + iv.usage, 0) / days;
      alerts.push({
        level: 'danger', kind: 'sustained', t: intervals.at(-1).t1,
        title: `Usage has stayed high for ${Math.round(days)} days (since ${prettyDay(intervals[run.k].t0)})`,
        detail: `${fmtQty(rate, meter, true)} vs normal ${fmtQty(run.base, meter, true)}, about ${fmtQty(extra, meter)} extra so far. ${CAUSES[meter.kind] ?? ''}`.trim(),
      });
    }
  }

  // Spikes: an interval well above the normal of the 4 weeks before it.
  for (const iv of intervals) {
    if (iv.days < 0.5 || iv.quiet) continue;
    const base = baselineBefore(daily, isoDay(iv.t0));
    if (base === null) continue;
    if (iv.rate > Math.max(base * 1.5, base + minDelta)) spikes.push({ ...iv, baseline: base });
  }
  for (const s of spikes.filter((s) => s.t1 >= recentFrom && s.t0 < runFrom).slice(-3)) {
    const pct = s.baseline > 0 ? Math.round((s.rate / s.baseline - 1) * 100) : null;
    alerts.push({
      level: 'warn', kind: 'spike', t: s.t1,
      title: `Spike: ${fmtQty(s.rate, meter, true)} from ${prettyDay(s.t0)} to ${prettyDay(s.t1)}`,
      detail: `${pct === null ? 'Above' : pct + '% above'} your normal ${fmtQty(s.baseline, meter, true)}; about ${fmtQty((s.rate - s.baseline) * s.days, meter)} extra.`,
    });
  }

  // No-use checks: the meter should not move while nothing is in use.
  const quiet = intervals.filter((iv) => iv.quiet);
  for (const q of quiet.slice(-2)) {
    const hours = Math.round(q.days * 24 * 10) / 10;
    if (q.usage > 0) {
      alerts.push({
        level: 'danger', kind: 'leak', t: q.t1,
        title: `Meter moved during the no-use check on ${prettyDay(q.t0)}`,
        detail: `${fmtQty(q.usage, meter)} in ${hours} h with nothing in use: a leak or a device you didn't know was on, about ${fmtQty(q.rate, meter, true)}.`,
      });
    } else {
      alerts.push({ level: 'ok', kind: 'leak-ok', t: q.t1, title: `No-use check on ${prettyDay(q.t0)} passed`, detail: `The meter did not move in ${hours} h.` });
    }
  }

  for (const i of issues.filter((i) => i.status === 'suspect')) {
    alerts.push({ level: 'warn', kind: 'typo', t: i.t, title: `Check the reading ${i.value} on ${prettyDay(i.t)}`, detail: `It is ${i.issue}, so it is left out of the usage figures. Fix or delete it if it was mistyped.` });
  }

  if (last && today) {
    const age = Math.floor((todayMs - dayStart(last.t)) / DAY);
    if (age >= staleDays) alerts.push({ level: 'info', kind: 'stale', t: todayMs, title: `Last reading was ${age} days ago`, detail: 'Read the meter every 1–3 days to catch leaks and spikes while they are small.' });
  }
  const rank = { danger: 0, warn: 1, info: 2, ok: 3 };
  alerts.sort((a, b) => rank[a.level] - rank[b.level] || b.t - a.t);
  return { alerts, spikes };
}
