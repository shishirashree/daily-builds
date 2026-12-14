// CSV import/export of readings. One row per reading:
//   meter,date,time,value,flags,note
// flags: "replaced" (new meter starts here) and/or "quiet" (no-use check), joined by "|".
import { checkReading, parseValue } from './readings.js';
import { parseWhen, isoDay, hhmm } from './dates.js';

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function toCSV(readings, meters) {
  const name = Object.fromEntries(meters.map((m) => [m.id, m.name]));
  const lines = ['meter,date,time,value,flags,note'];
  const sorted = [...readings].sort((a, b) => parseWhen(a.date, a.time) - parseWhen(b.date, b.time));
  for (const r of sorted) {
    const flags = [r.replaced && 'replaced', r.quiet && 'quiet'].filter(Boolean).join('|');
    lines.push([name[r.meter] ?? r.meter, r.date, r.time ?? '', r.value, flags, r.note ?? ''].map(cell).join(','));
  }
  return lines.join('\n') + '\n';
}

export function guessKind(name) {
  const n = name.toLowerCase();
  if (/water|jal|kl\b|m3/.test(n)) return 'water';
  if (/gas|png|lpg/.test(n)) return 'gas';
  return 'electricity';
}

/**
 * Read readings from CSV. Meters are matched by name (case-insensitive);
 * unknown names become new meters with defaults for their guessed kind.
 * Bad rows are skipped and reported with their line number.
 */
export function readingsFromCSV(text, meters, makeMeter) {
  const rows = parseCSV(text);
  if (!rows.length) return { readings: [], newMeters: [], errors: [{ line: 1, message: 'the file is empty' }] };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (n) => head.indexOf(n);
  const [ci, cd, ct, cv, cf, cn] = ['meter', 'date', 'time', 'value', 'flags', 'note'].map(col);
  if (cd < 0 || cv < 0) {
    return { readings: [], newMeters: [], errors: [{ line: 1, message: 'header must include "date" and "value" columns (and usually "meter")' }] };
  }
  const byName = new Map(meters.map((m) => [m.name.toLowerCase(), m]));
  const readings = [], newMeters = [], errors = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const meterName = (ci >= 0 ? r[ci] : '').trim() || meters[0]?.name || 'Electricity';
    let value;
    try { value = parseValue(r[cv]); } catch (e) { errors.push({ line, message: e.message }); return; }
    const flags = (cf >= 0 ? r[cf] ?? '' : '').toLowerCase();
    const reading = {
      date: (r[cd] ?? '').trim(), time: (ct >= 0 ? r[ct] ?? '' : '').trim(), value,
      replaced: /replaced/.test(flags), quiet: /quiet/.test(flags), note: (cn >= 0 ? r[cn] ?? '' : '').trim(),
    };
    const err = checkReading(reading);
    if (err) { errors.push({ line, message: err }); return; }
    // normalise DD/MM/YYYY to ISO
    const t = parseWhen(reading.date, reading.time);
    reading.date = isoDay(t);
    reading.time = reading.time ? hhmm(t) : '';
    let m = byName.get(meterName.toLowerCase());
    if (!m) { m = makeMeter(meterName, guessKind(meterName)); byName.set(meterName.toLowerCase(), m); newMeters.push(m); }
    reading.meter = m.id;
    readings.push(reading);
  });
  return { readings, newMeters, errors };
}
