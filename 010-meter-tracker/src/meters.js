// Meter definitions with sensible defaults per kind, plus the whole-meter
// report the UI and CLI both use.
import { analyseReadings } from './readings.js';
import { dailySeries, findAlerts } from './usage.js';
import { cycleReport } from './tariff.js';

// Example slabs only: replace with your own board's tariff card.
export const DEFAULTS = {
  electricity: { unit: 'kWh', digits: 5, tariff: { mode: 'telescopic', fixed: 120, slabs: [{ upTo: 100, rate: 3.5 }, { upTo: 200, rate: 4.95 }, { upTo: 400, rate: 6.65 }, { upTo: null, rate: 7.6 }] }, cycle: { startDay: 1, months: 1, anchorMonth: 1 } },
  water: { unit: 'kL', digits: 5, tariff: { mode: 'telescopic', fixed: 50, slabs: [{ upTo: 8, rate: 7 }, { upTo: 25, rate: 11 }, { upTo: 50, rate: 26 }, { upTo: null, rate: 45 }] }, cycle: { startDay: 1, months: 1, anchorMonth: 1 } },
  gas: { unit: 'SCM', digits: 5, tariff: { mode: 'telescopic', fixed: 0, slabs: [{ upTo: null, rate: 50 }] }, cycle: { startDay: 1, months: 2, anchorMonth: 1 } },
};

export function makeMeter(id, name, kind = 'electricity', overrides = {}) {
  const d = structuredClone(DEFAULTS[kind] ?? DEFAULTS.electricity);
  return { id, name, kind, ...d, ...overrides };
}

/** Everything the dashboard shows for one meter. */
export function meterReport(meter, readings, { today } = {}) {
  const mine = readings.filter((r) => r.meter === meter.id);
  const analysis = analyseReadings(mine, meter);
  const daily = dailySeries(analysis.intervals);
  const { alerts, spikes } = findAlerts(meter, analysis, daily, { today });
  const last = analysis.points.filter((p) => p.status === 'ok').at(-1);
  const cycle = analysis.intervals.length ? cycleReport(analysis.intervals, meter, last.t) : null;
  return { meter, analysis, daily, alerts, spikes, cycle, last };
}
