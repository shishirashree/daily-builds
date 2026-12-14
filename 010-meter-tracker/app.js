// UI wiring only: all calculations live in src/ and are shared with the CLI and tests.
import { meterReport, makeMeter } from './src/meters.js';
import { sampleData } from './src/sample.js';
import { parseValue, checkReading } from './src/readings.js';
import { baselineBefore, fmtQty, displayUnit } from './src/usage.js';
import { parseSlabs, slabsToText, fmtMoney } from './src/tariff.js';
import { toCSV, readingsFromCSV } from './src/csv.js';
import { localToday, parseWhen, isoDay, prettyDay, DAY } from './src/dates.js';

const KEY = 'meter-tracker-v1';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = localToday();

let state = load();
let showAll = false;
let current = state.current && state.meters.some((m) => m.id === state.current) ? state.current : state.meters[0]?.id;

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.meters) && Array.isArray(s.readings)) return s;
  } catch { /* storage blocked or corrupt: fall back to the sample */ }
  return { ...sampleData(today), sample: true };
}
function save() {
  state.current = current;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: works for this visit only */ }
}
const meter = () => state.meters.find((m) => m.id === current);
const flash = (id, text) => { $(id).textContent = text; if (text) setTimeout(() => { if ($(id).textContent === text) $(id).textContent = ''; }, 4000); };

function render() {
  const m = meter();
  $('samplebar').hidden = !state.sample;
  $('tabs').innerHTML = state.meters.map((x) => `<button type="button" class="small" data-id="${esc(x.id)}" aria-pressed="${x.id === current}">${esc(x.name)}</button>`).join('');
  if (!m) { $('figs').innerHTML = ''; $('alerts').innerHTML = '<li class="info"><b>Add a meter to begin</b></li>'; return; }
  document.documentElement.style.setProperty('--accent', `var(--${{ electricity: 'amber', water: 'blue', gas: 'green' }[m.kind] ?? 'amber'})`);
  $('unitlabel').textContent = `(${m.unit})`;
  $('value').placeholder = m.kind === 'water' ? 'e.g. 1348.142' : 'e.g. 45231';
  const r = meterReport(m, state.readings, { today });
  renderOdo(m, r);
  renderFigs(m, r);
  renderChart(m, r);
  renderAlerts(m, r);
  renderSlabs(m, r);
  renderRows(m, r);
  fillMeterForm(m);
}

function renderOdo(m, r) {
  if (!r.last) { $('wheels').innerHTML = '<span>–</span>'; $('lastinfo').textContent = 'No readings yet'; return; }
  const [whole, dec = ''] = String(r.last.value).split('.');
  const w = whole.padStart(m.digits || whole.length, '0');
  $('wheels').innerHTML = [...w].map((d) => `<span>${d}</span>`).join('') + (dec ? '<span class="dot">.</span>' + [...dec].map((d) => `<span class="dec">${d}</span>`).join('') : '');
  $('wheels').setAttribute('aria-label', `Last reading ${r.last.value} ${m.unit}`);
  $('lastinfo').textContent = `${m.unit}, read ${prettyDay(r.last.t, true)}${r.last.time ? ' at ' + r.last.time : ''}`;
}

function renderFigs(m, r) {
  const c = r.cycle;
  if (!c) { $('figs').innerHTML = '<div><span>Add two readings</span><b>to see usage</b></div>'; return; }
  const recent = Object.entries(r.daily).sort().slice(-7).map(([, v]) => v);
  const avg = recent.reduce((a, b) => a + b, 0) / (recent.length || 1);
  $('figs').innerHTML = [
    ['Last 7 days', fmtQty(avg, m, true)],
    [`Used since ${prettyDay(c.start)}`, fmtQty(c.used, m)],
    [`On pace for, by ${prettyDay(parseWhen(c.endIso))}`, fmtQty(c.projected, m)],
    ['Estimated bill', fmtMoney(c.projectedBill.total)],
  ].map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
}

function renderChart(m, r) {
  const svg = $('chart');
  const days = [];
  const end = r.last ? parseWhen(isoDay(r.last.t)) : parseWhen(today);
  for (let d = end - 59 * DAY; d <= end; d += DAY) {
    const k = isoDay(d);
    days.push({ k, d, v: r.daily[k], base: baselineBefore(r.daily, k) });
  }
  const { unit, factor } = displayUnit(m);
  const high = days.filter((x) => x.v !== undefined && x.base !== null && x.v > x.base * 1.3).length;
  $('charttitle').textContent = high ? `${high} of the last 60 days were well above normal` : 'Usage per day, last 60 days';
  $('chartnote').textContent = `${unit} per day. Each reading's usage is spread evenly over the days since the previous one.`;
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    const L = 44, R = 26, T = 12, B = 26;
    const max = Math.max(1e-9, ...days.map((x) => Math.max(x.v ?? 0, x.base ?? 0))) * factor;
    const step = niceStep(max / 4);
    const top = Math.ceil(max / step) * step;
    const y = (v) => T + (H - T - B) * (1 - v / top);
    const bw = (W - L - R) / days.length;
    let out = '';
    for (let v = 0; v <= top + 1e-9; v += step) out += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(2)}</text>`;
    days.forEach((x, i) => {
      if (x.v === undefined) return;
      const hot = x.base !== null && x.v > x.base * 1.3;
      out += `<rect x="${L + i * bw + 1}" y="${y(x.v * factor)}" width="${Math.max(1, bw - 2)}" height="${y(0) - y(x.v * factor)}" fill="var(--${hot ? 'red' : 'bar'})"><title>${prettyDay(x.d)}: ${fmtQty(x.v, m, true)}</title></rect>`;
    });
    const pts = days.map((x, i) => x.base === null ? null : `${L + (i + 0.5) * bw},${y(x.base * factor)}`);
    let seg = [];
    for (const p of [...pts, null]) { if (p) seg.push(p); else { if (seg.length > 1) out += `<polyline points="${seg.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="3"/>`; seg = []; } }
    const every = W < 520 ? 14 : 7;
    days.forEach((x, i) => { if ((days.length - 1 - i) % every === 0) out += `<text x="${L + (i + 0.5) * bw}" y="${H - 6}" text-anchor="middle">${prettyDay(x.d)}</text>`; });
    svg.innerHTML = out;
  };
  draw();
  if (!svg._ro) { svg._ro = new ResizeObserver(() => svg._draw?.()); svg._ro.observe(svg); }
  svg._draw = draw;
}
function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

function renderAlerts(m, r) {
  const list = r.alerts.length ? r.alerts : [{ level: 'ok', title: r.cycle ? 'Nothing unusual' : 'Add at least two readings', detail: r.cycle ? 'Usage is in line with your normal. Try a no-use check now and then to catch slow leaks.' : 'Alerts compare each stretch with the 4 weeks before it, so they need about a week of readings to start.' }];
  $('alerts').innerHTML = list.map((a) => `<li class="${a.level}"><b>${esc(a.title)}</b><p>${esc(a.detail)}</p></li>`).join('');
}

function renderSlabs(m, r) {
  const c = r.cycle, bar = $('slabbar');
  if (!c || !m.tariff) { bar.innerHTML = ''; $('slabnote').textContent = 'Add readings to see where this cycle is heading.'; return; }
  const slabs = m.tariff.slabs;
  const finite = slabs.filter((s) => s.upTo !== null).map((s) => s.upTo);
  const span = Math.max(c.projected * 1.1, (finite.at(-1) ?? 0) * 1.15, 1);
  let from = 0;
  bar.innerHTML = slabs.map((s, i) => {
    const to = s.upTo ?? span, w = Math.max(0, (Math.min(to, span) - from) / span * 100);
    const shade = 12 + i * 18;
    const html = `<div style="width:${w}%;background:color-mix(in srgb,var(--accent) ${shade}%,var(--bg))" title="${s.upTo === null ? 'above ' + from : from + '–' + s.upTo} ${esc(m.unit)} at ₹${s.rate}">₹${s.rate}</div>`;
    from = to; return html;
  }).join('') + `<span class="mark" style="left:${Math.min(99, c.used / span * 100)}%" title="used so far"></span><span class="mark proj" style="left:${Math.min(99, c.projected / span * 100)}%" title="projected"></span>`;
  const s = c.slab;
  let note = `Black: used ${fmtQty(c.used, m)} by ${prettyDay(r.last.t)}. Red: on pace for ${fmtQty(c.projected, m)} (${fmtQty(c.ratePerDay, m, true)}) ≈ ${fmtMoney(c.projectedBill.total)}.`;
  if (s?.crossings.length) note += ` You'll pass ${s.crossings.map((x) => `${x.boundary} ${m.unit} around ${x.day}`).join(', then ')}.`;
  if (s?.target) note += ` To stay under ${s.target.boundary} ${m.unit}, keep to ${fmtQty(s.target.perDay, m, true)} for the remaining ${Math.round(c.daysLeft)} days; that saves about ${fmtMoney(s.target.saving)}.`;
  else if (s?.next) note += ` ${fmtQty(s.next.unitsLeft, m)} left before the ₹${s.next.nextRate} slab.`;
  if (m.tariff.mode === 'whole' && s?.next) note += ` Careful: on this tariff, unit ${s.next.boundary + 1} re-prices every unit, adding ${fmtMoney(s.jumpAtNext)} at once.`;
  if (c.estimatedDays > 0.5) note += ` (${Math.round(c.estimatedDays)} days before your first reading this cycle are estimated at pace.)`;
  $('slabnote').textContent = note;
}

function renderRows(m, r) {
  const byId = new Map(r.analysis.intervals.map((iv) => [iv.toId, iv]));
  const all = [...r.analysis.points].reverse();
  const pts = showAll ? all : all.slice(0, 15);
  $('more').hidden = all.length <= 15;
  $('more').textContent = showAll ? 'Show latest 15 only' : `Show all ${all.length} readings`;
  $('rows').innerHTML = pts.length ? pts.map((p) => {
    const iv = byId.get(p.id);
    const flags = [p.quiet && 'no-use check', p.replaced && 'new meter', p.rolledOver && 'dial rolled over', p.status !== 'ok' && p.issue].filter(Boolean);
    return `<tr class="${p.status === 'ok' ? '' : 'bad'}"><td>${prettyDay(p.t, true)}${p.time ? ' ' + esc(p.time) : ''}</td><td class="n">${esc(p.value)}</td><td class="n">${iv ? esc(fmtQty(iv.rate, m, true)) : ''}</td><td>${esc([p.note, ...flags].filter(Boolean).join('; '))}</td><td><button type="button" class="small" data-del="${esc(p.id)}" aria-label="Delete reading ${esc(p.value)}">Delete</button></td></tr>`;
  }).join('') : '<tr><td colspan="5">No readings for this meter yet.</td></tr>';
}

function fillMeterForm(m) {
  $('m-name').value = m.name; $('m-kind').value = m.kind; $('m-unit').value = m.unit;
  $('m-digits').value = m.digits ?? ''; $('m-fixed').value = m.tariff?.fixed ?? 0;
  $('m-start').value = m.cycle?.startDay ?? 1; $('m-months').value = String(m.cycle?.months ?? 1);
  $('m-slabs').value = m.tariff ? slabsToText(m.tariff.slabs) : ''; $('m-mode').value = m.tariff?.mode ?? 'telescopic';
}

function leaveSample() {
  if (!state.sample) return;
  state.sample = false;
}

$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (b) { current = b.dataset.id; showAll = false; $('adderr').textContent = ''; $('metererr').textContent = ''; save(); render(); }
});

$('addform').addEventListener('submit', (e) => {
  e.preventDefault();
  $('adderr').textContent = '';
  try {
    if (!meter()) throw new Error('Add a meter first.');
    const now = new Date(), pad = (n) => String(n).padStart(2, '0');
    // A blank time on today's date means "just now", stamped at save.
    const time = $('time').value || ($('date').value === localToday(now) ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : '');
    const reading = { id: uid(), meter: current, date: $('date').value, time, value: parseValue($('value').value), quiet: $('quiet').checked, replaced: $('replaced').checked, note: $('note').value.trim() };
    if (!reading.date) throw new Error('Pick the date you read the meter.');
    const err = checkReading(reading);
    if (err) throw new Error(err);
    if (reading.date > localToday()) throw new Error('That date is in the future.');
    leaveSample();
    state.readings.push(reading);
    save();
    const r = meterReport(meter(), state.readings, { today });
    const p = r.analysis.points.find((x) => x.id === reading.id);
    if (p && p.status !== 'ok') $('adderr').textContent = `Saved, but it is ${p.issue}. Check the number.`;
    else flash('addmsg', `Saved ${reading.value} ${meter().unit}.`);
    $('value').value = ''; $('note').value = ''; $('quiet').checked = false; $('replaced').checked = false;
    render();
  } catch (err) { $('adderr').textContent = err.message; }
});

$('more').addEventListener('click', () => { showAll = !showAll; render(); });

$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-del]');
  if (!b) return;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Confirm'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'Delete'; } }, 3000); return; }
  state.readings = state.readings.filter((r) => r.id !== b.dataset.del);
  save(); render();
});

$('meterform').addEventListener('submit', (e) => {
  e.preventDefault();
  $('metererr').textContent = '';
  try {
    const name = $('m-name').value.trim();
    if (!name) throw new Error('Give the meter a name.');
    if (state.meters.some((x) => x.id !== current && x.name.toLowerCase() === name.toLowerCase())) throw new Error('Another meter already has that name.');
    const digits = $('m-digits').value.trim() ? Number($('m-digits').value) : null;
    if (digits !== null && !(Number.isInteger(digits) && digits >= 3 && digits <= 9)) throw new Error('Dial digits must be a whole number from 3 to 9, or blank.');
    const startDay = Number($('m-start').value);
    if (!(Number.isInteger(startDay) && startDay >= 1 && startDay <= 28)) throw new Error('Cycle start day must be 1 to 28.');
    const fixed = Number($('m-fixed').value || 0);
    if (!(fixed >= 0)) throw new Error('Fixed charge must be a number, 0 or more.');
    const slabs = parseSlabs($('m-slabs').value);
    const m = meter();
    Object.assign(m, { name, kind: $('m-kind').value, unit: $('m-unit').value.trim() || 'units', digits, tariff: { slabs, fixed, mode: $('m-mode').value }, cycle: { ...m.cycle, startDay, months: Number($('m-months').value) } });
    leaveSample(); save(); render(); flash('metermsg', 'Settings saved.');
  } catch (err) { $('metererr').textContent = err.message; }
});

$('addmeter').addEventListener('click', () => {
  let n = state.meters.length + 1;
  while (state.meters.some((m) => m.name === `Meter ${n}`)) n++;
  const m = makeMeter(uid(), `Meter ${n}`, 'electricity');
  state.meters.push(m); current = m.id; leaveSample(); save(); render();
  $('m-name').focus(); flash('metermsg', 'New meter added: name it and set its tariff.');
});

$('delmeter').addEventListener('click', (e) => {
  const b = e.currentTarget;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Really delete it and its readings?'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete meter'; }, 4000); return; }
  b.dataset.armed = ''; b.textContent = 'Delete meter';
  state.readings = state.readings.filter((r) => r.meter !== current);
  state.meters = state.meters.filter((m) => m.id !== current);
  current = state.meters[0]?.id; leaveSample(); save(); render();
});

$('fresh').addEventListener('click', () => {
  const e = makeMeter(uid(), 'Electricity', 'electricity'), w = makeMeter(uid(), 'Water', 'water');
  state = { meters: [e, w], readings: [], sample: false }; current = e.id; save(); render();
  flash('addmsg', 'Empty meters ready. Enter today\'s reading from your meter.');
  $('value').focus();
});

$('loadsample').addEventListener('click', () => {
  state = { ...sampleData(today), sample: true }; current = state.meters[0].id; save(); render();
  flash('datamsg', 'Sample data loaded.');
});

$('export').addEventListener('click', () => {
  const blob = new Blob([toCSV(state.readings, state.meters)], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `meter-readings-${today}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  flash('datamsg', `Exported ${state.readings.length} readings.`);
});

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  $('dataerr').textContent = '';
  if (!file) return;
  try {
    if (state.sample) state = { meters: [], readings: [], sample: false };
    const res = readingsFromCSV(await file.text(), state.meters, (name, kind) => makeMeter(uid(), name, kind));
    const seen = new Set(state.readings.map((r) => `${r.meter}|${r.date}|${r.time}|${r.value}`));
    const fresh = res.readings.filter((r) => !seen.has(`${r.meter}|${r.date}|${r.time}|${r.value}`)).map((r) => ({ ...r, id: uid() }));
    state.meters.push(...res.newMeters);
    state.readings.push(...fresh);
    if (!current || !state.meters.some((m) => m.id === current)) current = state.meters[0]?.id;
    save(); render();
    flash('datamsg', `Imported ${fresh.length} readings${res.readings.length - fresh.length ? `, skipped ${res.readings.length - fresh.length} already here` : ''}.`);
    if (res.errors.length) $('dataerr').textContent = res.errors.slice(0, 5).map((x) => `Line ${x.line}: ${x.message}`).join(' · ') + (res.errors.length > 5 ? ` · and ${res.errors.length - 5} more` : '');
  } catch (err) { $('dataerr').textContent = `Could not read that file: ${err.message}`; }
});

$('date').value = today;
$('date').max = today;
render();
