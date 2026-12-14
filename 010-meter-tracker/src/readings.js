// Turn raw meter readings into trustworthy usage intervals.
//
// Meters only ever count up, so a reading that is lower than the one before
// it is either a rollover (99998 -> 00012), a new meter, or a typo. We:
//   1. sort by time and drop exact duplicates,
//   2. split at readings marked "replaced" (a new meter starts there),
//   3. unwrap rollovers when the meter's digit count is known,
//   4. keep the longest non-decreasing run of readings and flag the rest as
//      suspected typos, which is the fewest readings that must be wrong.
import { parseWhen, DAY } from './dates.js';

/** Validate one reading object; returns an error message or null. */
export function checkReading(r) {
  if (!r || typeof r !== 'object') return 'missing reading';
  try { parseWhen(r.date, r.time); } catch (e) { return e.message; }
  if (typeof r.value !== 'number' || !Number.isFinite(r.value)) return 'reading must be a number';
  if (r.value < 0) return 'a meter reading cannot be negative';
  return null;
}

/** Parse what a person typed into the value box: "45,231.5" -> 45231.5 */
export function parseValue(text) {
  const s = String(text ?? '').trim().replace(/[,\s_]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`"${String(text ?? '').trim()}" is not a meter reading (digits only, e.g. 45231 or 1234.567)`);
  return Number(s);
}

// Longest non-decreasing subsequence (patience sorting); returns kept indices.
function longestNonDecreasing(values) {
  const tails = [], tailIdx = [], prev = new Array(values.length).fill(-1);
  values.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] <= v) lo = mid + 1; else hi = mid; }
    tails[lo] = v; tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  });
  const keep = new Set();
  for (let i = tailIdx[tails.length - 1] ?? -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

/**
 * @param readings [{id, date, time?, value, replaced?, quiet?, note?}] for ONE meter
 * @param meter    {digits?} digit count of the meter's dial, enables rollover handling
 * @returns {points, intervals, issues}
 */
export function analyseReadings(readings, meter = {}) {
  const mod = meter.digits ? 10 ** meter.digits : null;
  const points = readings
    .map((r, order) => ({ ...r, order, t: parseWhen(r.date, r.time), status: 'ok', issue: '' }))
    .sort((a, b) => a.t - b.t || a.order - b.order);

  // 1. duplicates and same-moment conflicts
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.t !== b.t || a.status !== 'ok') continue;
    if (a.value === b.value) { b.status = 'duplicate'; b.issue = 'same time and value as another reading'; }
    else { b.status = 'suspect'; b.issue = `a second, different reading at the same time as ${a.value}`; }
  }

  // 2-4. per meter segment
  const segments = [];
  for (const p of points) {
    if (p.status !== 'ok') continue;
    if (p.replaced || segments.length === 0) segments.push([]);
    segments[segments.length - 1].push(p);
  }
  const intervals = [];
  for (const seg of segments) {
    let offset = 0;
    seg.forEach((p, i) => {
      if (i > 0 && mod && seg[i - 1].value >= 0.8 * mod && p.value <= 0.2 * mod) {
        offset += mod; p.rolledOver = true;
      }
      p.adj = p.value + offset;
    });
    const keep = longestNonDecreasing(seg.map((p) => p.adj));
    const kept = seg.filter((_, i) => keep.has(i));
    seg.forEach((p, i) => {
      if (keep.has(i)) return;
      p.status = 'suspect';
      const later = kept.find((k) => k.t > p.t);
      p.issue = later && p.adj > later.adj
        ? `higher than the later reading ${later.value}`
        : 'lower than an earlier reading (if the meter was replaced, mark this reading "new meter")';
    });
    for (let i = 1; i < kept.length; i++) {
      const a = kept[i - 1], b = kept[i];
      const days = (b.t - a.t) / DAY;
      const usage = round(b.adj - a.adj);
      intervals.push({ t0: a.t, t1: b.t, days, usage, rate: usage / days, quiet: !!b.quiet, fromId: a.id, toId: b.id });
    }
  }
  const issues = points.filter((p) => p.status !== 'ok').map((p) => ({ id: p.id, t: p.t, value: p.value, status: p.status, issue: p.issue }));
  return { points, intervals, issues };
}

export const round = (x, dp = 6) => Math.round(x * 10 ** dp) / 10 ** dp;
