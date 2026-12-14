#!/usr/bin/env node
// Print the meter report for a readings CSV.
//   node cli.js samples/readings.csv [--meters samples/meters.json] [--today 2026-12-14]
import { readFileSync } from 'node:fs';
import { readingsFromCSV } from './src/csv.js';
import { makeMeter, meterReport } from './src/meters.js';
import { fmtQty } from './src/usage.js';
import { fmtMoney } from './src/tariff.js';
import { prettyDay, localToday } from './src/dates.js';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const metersFile = opt('--meters');
const today = opt('--today') ?? localToday();
if (args.length !== 1 || args[0].startsWith('-')) {
  console.error('usage: node cli.js <readings.csv> [--meters meters.json] [--today YYYY-MM-DD]');
  process.exit(2);
}
let meters = [], text;
try {
  if (metersFile) meters = JSON.parse(readFileSync(metersFile, 'utf8'));
  text = readFileSync(args[0], 'utf8');
} catch (e) { console.error(`error: ${e.message}`); process.exit(2); }

let n = 0;
const { readings, newMeters, errors } = readingsFromCSV(text, meters, (name, kind) => makeMeter(`m${++n}`, name, kind));
meters = [...meters, ...newMeters];
for (const e of errors) console.error(`line ${e.line}: ${e.message} (skipped)`);

const icon = { danger: '!!', warn: ' !', info: ' i', ok: 'ok' };
let worst = 0;
for (const m of meters) {
  const r = meterReport(m, readings, { today });
  console.log(`\n== ${m.name} (${m.kind}, ${m.unit}) ==`);
  if (!r.cycle) { console.log('Need at least two readings to show usage.'); continue; }
  const days = Object.entries(r.daily).sort();
  const recent = days.slice(-14).map(([, v]) => v);
  console.log(`Readings: ${r.analysis.points.length}, last ${prettyDay(r.last.t, true)} = ${r.last.value} ${m.unit}`);
  if (recent.length) console.log(`Last 14 days: ${fmtQty(recent.reduce((a, b) => a + b, 0) / recent.length, m, true)} on average`);
  const c = r.cycle;
  console.log(`Bill cycle ${prettyDay(c.start)} – ${prettyDay(Date.parse(c.endIso))}: used ${fmtQty(c.used, m)} so far (${fmtMoney(c.billSoFar.total)}), heading for ${fmtQty(c.projected, m)} ≈ ${fmtMoney(c.projectedBill.total)}`);
  for (const x of c.slab?.crossings ?? []) console.log(`  passes the ${x.boundary} ${m.unit} slab around ${x.day}`);
  if (c.slab?.target) console.log(`  stay under ${c.slab.target.boundary} ${m.unit}: keep to ${fmtQty(c.slab.target.perDay, m, true)} (saves ≈ ${fmtMoney(c.slab.target.saving)})`);
  for (const a of r.alerts) {
    console.log(`[${icon[a.level]}] ${a.title}\n     ${a.detail}`);
    if (a.level === 'danger') worst = 1;
  }
}
process.exitCode = worst;
