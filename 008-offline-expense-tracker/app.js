// UI wiring. All logic lives in src/ (tested with node:test); this file only renders and stores.
import { DEFAULT_CATEGORIES, categoryById, learnCategory } from './src/categories.js';
import { parseQuickEntry } from './src/parse.js';
import { summarizeMonth, groupByDay } from './src/summary.js';
import { toCSV, importCSV, mergeEntries, makeBackup, readBackup } from './src/csv.js';
import { formatMoney, parseAmount, toDecimalString } from './src/money.js';
import { localToday, monthOf, shiftMonth, isISODate, splitISO } from './src/dates.js';
import { sampleEntries, SAMPLE_BUDGETS } from './src/sample.js';
import { openStore, newId } from './src/store.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CATS = DEFAULT_CATEGORIES;
const today = () => localToday();

const state = {
  sample: true,
  entries: sampleEntries(today()),
  budgets: { ...SAMPLE_BUDGETS },
  learned: {},
  settings: { currency: 'INR' },
  month: monthOf(today()),
  editing: null,
  store: null,
};
const money = (v, o) => formatMoney(v, state.settings.currency, o);

// ---------- rendering ----------
function render() {
  const s = summarizeMonth(state.entries, state.month, { today: today(), budgets: state.budgets });
  const [y, m] = state.month.split('-').map(Number);
  $('monthLabel').textContent = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  $('next').disabled = state.month >= monthOf(today());
  renderFigs(s);
  renderFinding(s);
  drawPace();
  renderCats(s);
  renderDays();
  renderBudgets();
  $('banner').hidden = !state.sample;
  $('bannerText').textContent = 'You are looking at sample entries. Nothing is saved until you add your own: your first entry clears the sample.';
  $('storeInfo').textContent = state.sample
    ? 'Sample mode: nothing is stored yet.'
    : `${state.entries.length} entries saved in this browser (${state.store?.kind ?? '…'}). Download a backup now and then: clearing site data deletes them.`;
}

function renderFigs(s) {
  const figs = [
    ['Spent', money(s.expense, { compact: true }), ''],
    ['Income', money(s.income, { compact: true }), ''],
  ];
  if (s.totalBudget) {
    const left = s.totalBudget - s.expense;
    figs.push([left >= 0 ? 'Left in budget' : 'Over budget', money(Math.abs(left), { compact: true }), left < 0 ? 'warn' : '']);
    if (s.dailyAllowance !== null) figs.push(['Can spend per day', money(s.dailyAllowance, { compact: true }), s.totalStatus === 'at-risk' ? 'warn' : '']);
  } else {
    figs.push(['Average per day', money(s.avgPerDay, { compact: true }), '']);
  }
  $('figs').innerHTML = figs.map(([l, v, c]) => `<div class="${c}"><span>${l}</span><b>${esc(v)}</b></div>`).join('');
}

function renderFinding(s) {
  let t;
  if (!s.count) t = 'No entries this month yet.';
  else if (s.elapsed === 0) t = 'This month has not started.';
  else if (s.elapsed >= s.daysInMonth) t = `Month closed at ${money(s.expense, { compact: true })} spent` + (s.totalBudget ? (s.expense > s.totalBudget ? `, ${money(s.expense - s.totalBudget, { compact: true })} over budget.` : `, ${money(s.totalBudget - s.expense, { compact: true })} under budget.`) : '.');
  else t = `At this pace the month ends near ${money(s.projectedExpense, { compact: true })}` + (s.totalBudget ? (s.projectedExpense > s.totalBudget ? `, ${money(s.projectedExpense - s.totalBudget, { compact: true })} over budget.` : `, within the ${money(s.totalBudget, { compact: true })} budget.`) : '.');
  $('finding').textContent = t;
}

const fig = $('fig');
function drawPace() {
  const s = summarizeMonth(state.entries, state.month, { today: today(), budgets: state.budgets });
  const W = fig.clientWidth, H = fig.clientHeight;
  if (!W || !H) return;
  const L = 8, R = W < 520 ? 70 : 96, T = 16, B = 26;
  const cum = []; let run = 0;
  for (let d = 0; d < s.elapsed; d++) { run += s.byDay[d]; cum.push(run); }
  const max = Math.max(1, s.totalBudget * 1.08, s.projectedExpense * 1.05, run * 1.08);
  const x = (d) => L + (d / s.daysInMonth) * (W - L - R);
  const yv = (v) => T + (1 - v / max) * (H - T - B);
  let svg = '';
  const step = W < 520 ? 10 : 5;
  for (let d = 1; d <= s.daysInMonth; d++) {
    if (d === 1 || d % step === 0) svg += `<text x="${x(d - 0.5)}" y="${H - 6}" text-anchor="middle">${d}</text>`;
  }
  svg += `<line x1="${L}" x2="${W - R}" y1="${yv(0)}" y2="${yv(0)}" stroke="var(--rule)" stroke-width="1.5"/>`;
  if (s.totalBudget) {
    svg += `<line x1="${x(0)}" y1="${yv(0)}" x2="${x(s.daysInMonth)}" y2="${yv(s.totalBudget)}" stroke="var(--grey)" stroke-width="1" stroke-dasharray="2 4"/>`;
    svg += `<line x1="${L}" x2="${W - R}" y1="${yv(s.totalBudget)}" y2="${yv(s.totalBudget)}" stroke="var(--ink)" stroke-width="1.5"/>`;
    svg += `<text x="${W - R + 6}" y="${yv(s.totalBudget) + 4}" style="fill:var(--ink)">Budget</text>`;
    svg += `<text x="${W - R + 6}" y="${yv(s.totalBudget) + 20}">${esc(money(s.totalBudget, { compact: true }))}</text>`;
  }
  if (cum.length) {
    let p = `M${x(0)},${yv(0)}`;
    cum.forEach((v, i) => { p += ` L${x(i)},${yv(v)} L${x(i + 1)},${yv(v)}`; });
    svg += `<path d="${p} L${x(cum.length)},${yv(0)} Z" fill="var(--mass)" opacity=".9"/>`;
    const over = s.totalBudget && s.projectedExpense > s.totalBudget;
    if (s.elapsed < s.daysInMonth) {
      svg += `<line x1="${x(cum.length)}" y1="${yv(run)}" x2="${x(s.daysInMonth)}" y2="${yv(s.projectedExpense)}" stroke="${over ? 'var(--orange)' : 'var(--mass)'}" stroke-width="2.5" stroke-dasharray="6 5"/>`;
      svg += `<circle cx="${x(s.daysInMonth)}" cy="${yv(s.projectedExpense)}" r="4" fill="${over ? 'var(--orange)' : 'var(--mass)'}"/>`;
      const ly = Math.abs(yv(s.projectedExpense) - yv(s.totalBudget)) < 34 ? yv(s.projectedExpense) - 14 : yv(s.projectedExpense) + 4;
      svg += `<text x="${W - R + 6}" y="${Math.max(14, ly)}" style="fill:${over ? 'var(--orange)' : 'var(--ink)'};font-weight:600">${esc(money(s.projectedExpense, { compact: true }))}</text>`;
    }
    const tx = Math.min(x(cum.length), W - R - 10);
    svg += `<text x="${tx}" y="${Math.max(14, yv(run) - 8)}" text-anchor="end" style="fill:var(--ink);font-weight:600">${esc(money(run, { compact: true }))} so far</text>`;
  } else {
    svg += `<text x="${(W - R) / 2}" y="${H / 2}" text-anchor="middle">Nothing spent yet this month</text>`;
  }
  fig.innerHTML = `<svg role="img" aria-label="Cumulative spending this month against budget">${svg}</svg>`;
}
const ro = new ResizeObserver(drawPace);
ro.observe(fig);

function renderCats(s) {
  $('alerts').innerHTML = s.alerts.map((a) => `<li>${esc(a.text)} <b>${esc(money(a.amount, { compact: true }))}</b></li>`).join('');
  const top = Math.max(1, ...s.categories.map((c) => Math.max(c.spent, c.budget)));
  $('cats').innerHTML = s.categories.length ? s.categories.map((c) => {
    const note = c.status === 'over' ? `Over by ${money(c.spent - c.budget, { compact: true })}`
      : c.status === 'at-risk' ? `Heading for ${money(c.projected, { compact: true })} of ${money(c.budget, { compact: true })}`
      : c.budget ? `${money(c.budget - c.spent, { compact: true })} left of ${money(c.budget, { compact: true })}`
      : c.previous ? `Last month ${money(c.previous, { compact: true })}` : '';
    return `<li class="${c.status}"><span class="nm">${esc(c.name)}</span>
      <span class="track"><i style="width:${(c.spent / top) * 100}%;background:${c.status === 'over' ? 'var(--orange)' : c.color}"></i>${c.budget ? `<span class="lim" style="left:${(c.budget / top) * 100}%"></span>` : ''}</span>
      <span class="v">${esc(money(c.spent, { compact: true }))}</span>${note ? `<span class="note">${esc(note)}</span>` : ''}</li>`;
  }).join('') : '<li class="empty">No spending recorded this month.</li>';
}

function renderDays() {
  const groups = groupByDay(state.entries, state.month);
  if (!groups.length) { $('days').innerHTML = '<li class="empty">No entries this month. Type one above, like <b>120 lunch</b>.</li>'; return; }
  $('days').innerHTML = groups.map((g) => {
    const { y, m, d } = splitISO(g.date);
    const label = g.date === today() ? 'Today' : new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    return `<li><div class="dayh"><span>${esc(label)}</span><span>${g.spent ? esc(money(g.spent)) : ''}</span></div>` + g.entries.map((e) => {
      const c = categoryById(e.category);
      return `<div class="ent" data-id="${esc(e.id)}"><span class="dot" style="background:${c.color}"></span>
        <span class="t" data-act="edit" title="Edit">${esc(e.note || c.name)}<small>${esc(c.name)}${e.method ? ' · ' + esc(e.method) : ''}</small></span>
        <span class="a ${e.kind === 'income' ? 'inc' : ''}">${e.kind === 'income' ? '+' : ''}${esc(money(e.amount))}</span>
        <button type="button" data-act="del" aria-label="Delete">✕</button></div>`;
    }).join('') + '</li>';
  }).join('');
}

function renderBudgets() {
  const items = [{ id: 'total', name: 'Whole month' }, ...CATS.filter((c) => c.kind === 'expense')];
  if ($('budgets').childElementCount !== items.length) {
    $('budgets').innerHTML = items.map((c) => `<label>${esc(c.name)}<input id="b-${c.id}" inputmode="decimal" placeholder="No limit"></label>`).join('');
  }
  for (const c of items) $(`b-${c.id}`).value = state.budgets[c.id] ? toDecimalString(state.budgets[c.id]).replace(/\.00$/, '') : '';
  $('currency').value = state.settings.currency;
}

// ---------- persistence ----------
async function leaveSample() {
  if (!state.sample) return;
  state.sample = false;
  state.entries = [];
  state.budgets = {};
  await state.store.set('started', true);
  await state.store.set('budgets', {});
}

async function addEntries(list) {
  await leaveSample();
  const stamped = list.map((e, i) => ({ id: newId(), createdAt: Date.now() + i, ...e }));
  await state.store.putEntries(stamped);
  state.entries.push(...stamped);
  return stamped;
}

// ---------- quick entry ----------
const quick = $('quick');
let parsed = null;
function updatePreview() {
  const text = quick.value.trim();
  const p = $('preview');
  if (!text) { parsed = null; p.className = 'preview'; p.innerHTML = 'Type amount and what it was for. Dates like <b>yesterday</b> or <b>3 dec</b> and <b>cash/upi/card</b> are understood.'; return; }
  const r = parseQuickEntry(text, { today: today(), learned: state.learned });
  if (!r.ok) { parsed = null; p.className = 'preview err'; p.textContent = r.error; return; }
  parsed = r;
  const e = r.entry;
  const c = categoryById(e.category);
  const why = r.guess.reason === 'learned' ? ` (you filed "${r.guess.word}" there before)` : r.guess.reason === 'keyword' ? ` (from "${r.guess.word}")` : '';
  p.className = 'preview';
  p.innerHTML = `<b>${e.kind === 'income' ? 'Income' : 'Expense'} ${esc(money(e.amount))}</b> · ${esc(c.name)}${esc(why)} · ${esc(e.date === today() ? 'today' : e.date)}${e.method ? ' · ' + esc(e.method) : ''}${r.notes.length ? '<br>' + esc(r.notes.join(' ')) : ''}`;
  fillDetail(e);
}

function fillDetail(e) {
  $('fAmount').value = e.amount ? toDecimalString(e.amount).replace(/\.00$/, '') : '';
  $('fDate').value = e.date; $('fKind').value = e.kind; $('fCat').value = e.category; $('fNote').value = e.note; $('fMethod').value = e.method || '';
}

quick.addEventListener('input', updatePreview);
$('quickForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  updatePreview();
  if (!parsed) { quick.focus(); return; }
  const wasSample = state.sample;
  const [e] = await addEntries([parsed.entry]);
  state.month = monthOf(e.date);
  quick.value = ''; updatePreview(); render();
  toast(wasSample ? 'Sample cleared. Your entry is saved on this device.' : `Added ${money(e.amount)} · ${categoryById(e.category).name}`, () => removeEntry(e.id, false));
});

$('fCat').innerHTML = ['expense', 'income'].map((k) => `<optgroup label="${k === 'expense' ? 'Expenses' : 'Income'}">${CATS.filter((c) => c.kind === k).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
$('fCat').addEventListener('change', () => { $('fKind').value = categoryById($('fCat').value).kind; });

$('saveDetail').addEventListener('click', async () => {
  const amount = parseAmount($('fAmount').value);
  const date = $('fDate').value;
  if (!amount) return showPreviewError('Enter an amount above zero.');
  if (!isISODate(date)) return showPreviewError('Pick a valid date.');
  const e = { date, amount, kind: $('fKind').value, category: $('fCat').value, note: $('fNote').value.trim(), method: $('fMethod').value };
  if (categoryById(e.category).kind !== e.kind) return showPreviewError('That category is for ' + categoryById(e.category).kind + ', not ' + e.kind + '.');
  if (e.note) { state.learned = learnCategory(state.learned, e.note, e.category); if (!state.sample) await state.store.set('learned', state.learned); }
  if (state.editing) {
    const old = state.entries.find((x) => x.id === state.editing);
    Object.assign(old, e);
    if (!state.sample) await state.store.putEntries([old]);
    stopEdit(); toast('Entry updated.');
  } else {
    await addEntries([e]); toast(`Added ${money(e.amount)}`);
  }
  state.month = monthOf(date);
  quick.value = ''; updatePreview(); render();
});
function showPreviewError(t) { const p = $('preview'); p.className = 'preview err'; p.textContent = t; }
function stopEdit() { state.editing = null; $('cancelEdit').hidden = true; $('moreSum').textContent = 'Edit details'; $('saveDetail').textContent = 'Save entry'; }
$('cancelEdit').addEventListener('click', () => { stopEdit(); $('more').open = false; });

$('days').addEventListener('click', async (ev) => {
  const row = ev.target.closest('.ent'); if (!row) return;
  const act = ev.target.closest('[data-act]')?.dataset.act;
  const e = state.entries.find((x) => x.id === row.dataset.id);
  if (!e) return;
  if (act === 'del') return removeEntry(e.id, true);
  if (act === 'edit') {
    state.editing = e.id; fillDetail(e);
    $('more').open = true; $('cancelEdit').hidden = false; $('moreSum').textContent = 'Editing entry'; $('saveDetail').textContent = 'Save changes';
    $('fAmount').focus();
  }
});

async function removeEntry(id, offerUndo) {
  const i = state.entries.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [gone] = state.entries.splice(i, 1);
  if (!state.sample) await state.store.deleteEntry(id);
  render();
  if (offerUndo) toast(`Deleted ${money(gone.amount)} ${gone.note}`, async () => {
    state.entries.push(gone); if (!state.sample) await state.store.putEntries([gone]); render();
  });
}

// ---------- toast ----------
let toastTimer;
function toast(text, undo) {
  $('toastText').textContent = text;
  $('toastBtn').hidden = !undo;
  $('toastBtn').onclick = async () => { $('toast').hidden = true; await undo(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

// ---------- month nav, budgets, data ----------
$('prev').addEventListener('click', () => { state.month = shiftMonth(state.month, -1); render(); });
$('next').addEventListener('click', () => { state.month = shiftMonth(state.month, 1); render(); });

$('saveBudgets').addEventListener('click', async () => {
  const next = {}; const bad = [];
  for (const inp of $('budgets').querySelectorAll('input')) {
    const v = inp.value.trim(); if (!v) continue;
    const a = parseAmount(v);
    if (!a) bad.push(inp.parentElement.firstChild.textContent); else next[inp.id.slice(2)] = a;
  }
  const msg = $('budgetMsg');
  if (bad.length) { msg.className = 'msg err'; msg.textContent = `Not a valid amount: ${bad.join(', ')}.`; return; }
  await leaveSample();
  state.budgets = next; await state.store.set('budgets', next);
  msg.className = 'msg'; msg.textContent = 'Budgets saved.'; render();
});
$('currency').addEventListener('change', async () => {
  state.settings.currency = $('currency').value;
  if (!state.sample) await state.store.set('settings', state.settings);
  render();
});

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const dataMsg = (t, err) => { $('dataMsg').className = err ? 'msg err' : 'msg'; $('dataMsg').textContent = t; };
$('expMonth').addEventListener('click', () => {
  const list = state.entries.filter((e) => monthOf(e.date) === state.month);
  download(`expenses-${state.month}.csv`, toCSV(list), 'text/csv'); dataMsg(`Exported ${list.length} entries for ${state.month}.`);
});
$('expAll').addEventListener('click', () => { download(`expenses-all-${today()}.csv`, toCSV(state.entries), 'text/csv'); dataMsg(`Exported ${state.entries.length} entries.`); });
$('backup').addEventListener('click', () => {
  download(`expense-backup-${today()}.json`, makeBackup(state), 'application/json'); dataMsg('Backup downloaded. Import it on any device to restore.');
});
$('importFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    let incoming; let extra = '';
    if (/\.json$/i.test(file.name) || text.trim().startsWith('{')) {
      const b = readBackup(text);
      incoming = b.entries.map(({ id, createdAt, ...e }) => e);
      await leaveSample();
      state.budgets = { ...b.budgets, ...state.budgets }; state.learned = { ...b.learned, ...state.learned };
      state.settings = { ...state.settings, ...b.settings }; await state.store.set('settings', state.settings);
      await state.store.set('budgets', state.budgets); await state.store.set('learned', state.learned);
    } else {
      const r = importCSV(text, { learned: state.learned });
      if (!r.entries.length) throw new Error(r.errors.slice(0, 3).join(' ') || 'No entries found.');
      incoming = r.entries;
      if (r.errors.length) extra = ` Skipped ${r.skippedRows} row(s): ${r.errors.slice(0, 2).join(' ')}`;
    }
    await leaveSample();
    const { added, duplicates } = mergeEntries(state.entries, incoming);
    await addEntries(added);
    if (added.length) state.month = monthOf(added.reduce((a, b) => (a.date > b.date ? a : b)).date);
    render();
    dataMsg(`Imported ${added.length} entries${duplicates ? `, ${duplicates} already present` : ''}.${extra}`, false);
  } catch (err) { dataMsg(`Import failed: ${err.message}`, true); }
});
let wipeArmed = false;
$('wipe').addEventListener('click', async () => {
  if (!wipeArmed) { wipeArmed = true; $('wipe').textContent = 'Tap again to erase everything'; setTimeout(() => { wipeArmed = false; $('wipe').textContent = 'Erase all data'; }, 4000); return; }
  wipeArmed = false; $('wipe').textContent = 'Erase all data';
  await state.store.clearEntries(); await state.store.set('budgets', {}); await state.store.set('learned', {});
  Object.assign(state, { entries: [], budgets: {}, learned: {}, sample: false }); await state.store.set('started', true);
  render(); dataMsg('All entries erased from this device.');
});
$('startFresh').addEventListener('click', async () => { await leaveSample(); render(); quick.focus(); });

let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('install').hidden = false; });
$('install').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('install').hidden = true; });

// ---------- boot: render sample immediately, then load saved data ----------
updatePreview();
render();
(async () => {
  try {
    state.store = await openStore();
    const started = await state.store.get('started');
    if (started) {
      state.sample = false;
      state.entries = await state.store.allEntries();
      state.budgets = (await state.store.get('budgets')) ?? {};
      state.learned = (await state.store.get('learned')) ?? {};
      state.settings = { currency: 'INR', ...((await state.store.get('settings')) ?? {}) };
    }
    navigator.storage?.persist?.().catch(() => {});
  } catch (err) {
    dataMsg('Could not open on-device storage: ' + err.message, true);
  }
  render();
})();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* sandboxed or unsupported: app still works online */ });
}
