// SAMPLE DATA, generated relative to "today" so the demo always looks current.
// Two made-up meters: an electricity meter whose geyser thermostat failed a
// week ago, and a water meter with a running-toilet leak that a night-time
// no-use check confirms. One reading has a deliberate typo.
import { makeMeter } from './meters.js';
import { parseWhen, isoDay, DAY } from './dates.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function sampleData(today) {
  const end = parseWhen(today);
  const start = end - 92 * DAY;
  const meters = [
    makeMeter('elec', 'Home electricity', 'electricity', { cycle: { startDay: 5, months: 1, anchorMonth: 1 } }),
    makeMeter('water', 'Water (municipal)', 'water'),
  ];
  const readings = [];
  const rand = rng(20261214);

  // per-day usage, then cumulative value at any moment (even use within a day)
  const series = (base, wiggle, extra) => {
    const days = [];
    for (let d = start; d <= end + DAY; d += DAY) {
      const wd = new Date(d).getUTCDay();
      days.push(base + (wd === 0 || wd === 6 ? base * 0.18 : 0) + (rand() - 0.5) * wiggle + extra(d));
    }
    return days;
  };
  const valueAt = (days, v0, t) => {
    const x = (t - start) / DAY, i = Math.floor(x);
    let v = v0;
    for (let k = 0; k < i; k++) v += days[k];
    return v + days[i] * (x - i);
  };

  const elec = series(7.2, 2, (d) => (d >= end - 7 * DAY ? 5.5 : 0));
  const water = series(0.62, 0.14, (d) => (d >= end - 9 * DAY ? 0.3 : 0));

  const add = (meter, t, value, extra = {}) => readings.push({ id: `${meter}-${readings.length + 1}`, meter, date: isoDay(t), time: new Date(t).toISOString().slice(11, 16), value, note: '', ...extra });

  let t = start + 8 * 3600e3;
  let n = 0;
  while (t <= end + 9 * 3600e3) {
    let v = Math.round(valueAt(elec, 45210, t) * 10) / 10;
    n++;
    if (n === 18) { v += 1000; add('elec', t, v, { note: 'sample typo: one digit misread' }); }
    else add('elec', t, v);
    t += (1 + Math.floor(rand() * 3)) * DAY + Math.round((rand() - 0.5) * 60) * 60e3;
  }

  if (parseWhen(readings.at(-1).date) < end) add('elec', end + 8 * 3600e3, Math.round(valueAt(elec, 45210, end + 8 * 3600e3) * 10) / 10);

  const night = end - 2 * DAY + 23 * 3600e3, morning = night + 7 * 3600e3;
  t = start + 7 * 3600e3;
  while (t <= end + 8 * 3600e3) {
    if (t > night - DAY && t < morning + 12 * 3600e3) { t += DAY; continue; }
    add('water', t, Math.round(valueAt(water, 1284.512, t) * 1000) / 1000);
    t += (2 + Math.floor(rand() * 2)) * DAY;
  }
  const vNight = Math.round(valueAt(water, 1284.512, night) * 1000) / 1000;
  add('water', night, vNight, { note: 'all taps off, no-use check starts' });
  add('water', morning, Math.round((vNight + 0.3 * 7 / 24) * 1000) / 1000, { quiet: true, note: 'no-use check ends' });
  if (end + 7.5 * 3600e3 > morning + 12 * 3600e3) add('water', end + 7.5 * 3600e3, Math.round(valueAt(water, 1284.512, end + 7.5 * 3600e3) * 1000) / 1000);
  return { meters, readings };
}
