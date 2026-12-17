// Browser front end: the same modules the CLI and tests use.
import { parseRecipes } from './src/parse.js';
import { scaleRecipe, servesLabel } from './src/scale.js';
import { buildShoppingList, shoppingText } from './src/shopping.js';
import { fraction } from './src/units.js';
import { SAMPLE_RECIPES, SAMPLE_PANTRY, SAMPLE_PACKS } from './src/sample.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const store = {
  get(k, d) { try { const v = localStorage.getItem('recipe-scaler:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('recipe-scaler:' + k, JSON.stringify(v)); } catch { /* private mode: nothing to keep */ } },
};

const state = {
  people: store.get('people', 10),
  units: store.get('units', 'original'),
  gentle: store.get('gentle', false),
  overrides: store.get('overrides', {}), // recipe title -> target
  off: store.get('off', {}), // recipe title -> true when left out of the list
  ticked: store.get('ticked', {}),
};

$('recipes').value = store.get('recipes', SAMPLE_RECIPES);
$('pantry').value = store.get('pantry', SAMPLE_PANTRY);
$('packs').value = store.get('packs', SAMPLE_PACKS);
$('people').value = state.people;
$('gentle').checked = state.gentle;

let lastList = null;

function targetFor(r) {
  if (state.overrides[r.title] > 0) return state.overrides[r.title];
  if (r.make) return r.make;
  return r.servesUnit ? r.serves : state.people; // "makes 8 pancakes" recipes keep their own count
}

function render() {
  for (const b of document.querySelectorAll('[data-units]')) b.setAttribute('aria-pressed', String(b.dataset.units === state.units));
  let recipes;
  try {
    recipes = parseRecipes($('recipes').value);
  } catch (e) {
    $('banner').hidden = false;
    $('banner').textContent = `Could not read the recipes: ${e.message}`;
    return;
  }
  const problems = recipes.reduce((n, r) => n + r.errors.length, 0);
  $('banner').hidden = !problems && recipes.length > 0;
  $('banner').textContent = !recipes.length ? 'No recipes yet. Type or paste one below, starting with a "# Title" line.' : `${problems} line${problems === 1 ? '' : 's'} could not be read; they are marked in red and left out.`;

  const scaled = [];
  const cards = recipes.map((r, i) => {
    const target = targetFor(r);
    const s = scaleRecipe(r, target, { system: state.units, gentle: state.gentle });
    if (!state.off[r.title]) scaled.push(s);
    const lines = s.lines.map((l) => {
      if (l.unchanged) return `<li class="same"><b>${esc(l.text)}</b></li>`;
      const orig = l.ing.raw.replace(/^\s*[-*•]\s*/, '');
      const extras = [l.ing.prep, l.ing.note].filter(Boolean).join(', ');
      return `<li><b>${esc(l.qtyText)}</b> ${esc(l.name)}${extras ? ', ' + esc(extras) : ''}<small>${s.factor === 1 ? '' : 'was: ' + esc(orig)}${l.hint ? (s.factor === 1 ? '' : ' · ') + esc(l.hint) : ''}</small></li>`;
    }).join('');
    const errs = r.errors.map((e) => `<p class="err">Line ${e.line}: ${esc(e.message)}</p>`).join('');
    const warns = r.warnings.map((w) => `<li>${esc(w)}</li>`).join('');
    const notes = s.notes.map((n) => `<li>${esc(n)}</li>`).join('');
    const unit = r.servesUnit;
    const x = s.factor === 1 ? 'as written' : `×${fraction(s.factor).value === s.factor ? fraction(s.factor).text : Math.round(s.factor * 100) / 100}`;
    return `<article class="card" data-i="${i}">
      <header><h3>${esc(r.title)}</h3><span class="x">${esc(x)}</span></header>
      <div class="serve">
        <span>Recipe: ${esc(servesLabel(r.serves, unit))}. Make</span>
        <span class="step"><button type="button" data-act="down" aria-label="Less of ${esc(r.title)}">−</button><input type="number" inputmode="decimal" min="0.25" step="any" value="${esc(+target.toFixed(2))}" data-act="set" aria-label="${esc(r.title)}: amount to make" id="t${i}"><button type="button" data-act="up" aria-label="More of ${esc(r.title)}">+</button></span>
        <span>${esc(unit === 'batch' ? (target === 1 ? 'batch' : 'batches') : unit || (target === 1 ? 'serving' : 'servings'))}</span>
        <label class="chk"><input type="checkbox" data-act="include" ${state.off[r.title] ? '' : 'checked'}> On the list</label>
      </div>
      ${errs}
      <ul class="ing">${lines}</ul>
      ${notes || warns ? `<ul class="notes">${warns}${notes}</ul>` : ''}
    </article>`;
  });
  $('cards').innerHTML = cards.join('');

  const list = buildShoppingList(scaled, { system: state.units === 'us' ? 'us' : 'metric', pantry: $('pantry').value, packs: $('packs').value });
  lastList = list;
  const errs = list.errors.map((e) => `<p class="err">${esc(e.where)}, line ${e.line}: ${esc(e.message)}</p>`).join('');
  const aisles = list.aisles.map((a) => `<div class="aisle">${esc(a.name)}</div><ul class="items">${a.items.map((it) => {
    const id = 'k-' + it.key.replace(/[^a-z0-9]+/gi, '-');
    const done = state.ticked[it.key];
    const sub = [...it.hints, it.also, 'for ' + it.uses.join(', ')].filter(Boolean).join(' · ');
    return `<li class="${done ? 'done' : ''}"><input type="checkbox" id="${esc(id)}" data-key="${esc(it.key)}" ${done ? 'checked' : ''}><label for="${esc(id)}"><span class="nm">${esc(it.name)}</span> <span class="amt">${it.approx ? '≈ ' : ''}${esc(it.amount)}</span>${it.buy ? `<span class="buy">buy ${esc(it.buy.text)}</span>` : ''}<small class="muted">${esc(sub)}</small></label></li>`;
  }).join('')}</ul>`).join('');
  const have = list.have.length ? `<p class="have"><b>Already have:</b> ${list.have.map((h) => esc(h.name)).join(', ')}</p>` : '';
  const left = list.skipped.length ? `<p class="have">Left off: ${list.skipped.map(esc).join(', ')}</p>` : '';
  $('list').innerHTML = errs + (aisles || '<p class="muted">Nothing to buy. Tick "On the list" on a recipe to add it.</p>') + have + left;
  const n = scaled.length;
  $('summary').textContent = `${list.count} item${list.count === 1 ? '' : 's'} for ${n} recipe${n === 1 ? '' : 's'}`;
}

let timer;
function later() { clearTimeout(timer); timer = setTimeout(() => { save(); render(); }, 250); }
function save() {
  store.set('recipes', $('recipes').value);
  store.set('pantry', $('pantry').value);
  store.set('packs', $('packs').value);
  $('saved').textContent = 'Saved on this device';
}
const keep = () => { store.set('people', state.people); store.set('units', state.units); store.set('gentle', state.gentle); store.set('overrides', state.overrides); store.set('off', state.off); store.set('ticked', state.ticked); };

function setPeople(v) {
  if (!(v > 0) || v > 10000) { $('people').setCustomValidity('Enter a number above 0'); $('people').reportValidity(); return; }
  $('people').setCustomValidity('');
  state.people = v;
  state.overrides = {}; // a new headcount applies to every recipe again
  $('people').value = v;
  keep(); render();
}
$('peopleUp').onclick = () => setPeople(Math.floor(state.people) + 1);
$('peopleDown').onclick = () => setPeople(Math.max(1, Math.ceil(state.people) - 1));
$('people').addEventListener('change', () => setPeople(Number($('people').value)));
for (const b of document.querySelectorAll('[data-units]')) b.onclick = () => { state.units = b.dataset.units; keep(); render(); };
$('gentle').onchange = () => { state.gentle = $('gentle').checked; keep(); render(); };
for (const id of ['recipes', 'pantry', 'packs']) $(id).addEventListener('input', later);

$('cards').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const card = b.closest('.card');
  const r = parseRecipes($('recipes').value)[card.dataset.i];
  const cur = targetFor(r);
  const step = cur >= 4 ? 1 : 0.5;
  const next = b.dataset.act === 'up' ? Math.floor(cur / step) * step + step : Math.max(step, Math.ceil(cur / step) * step - step);
  state.overrides[r.title] = next;
  keep(); render();
  document.querySelector(`.card[data-i="${card.dataset.i}"] [data-act="${b.dataset.act}"]`)?.focus();
});
$('cards').addEventListener('change', (e) => {
  const el = e.target;
  const card = el.closest('.card');
  if (!card) return;
  const r = parseRecipes($('recipes').value)[card.dataset.i];
  if (el.dataset.act === 'include') { if (el.checked) delete state.off[r.title]; else state.off[r.title] = true; }
  if (el.dataset.act === 'set') {
    const v = Number(el.value);
    if (!(v > 0) || v > 10000) { el.setCustomValidity('Enter a number above 0'); el.reportValidity(); return; }
    state.overrides[r.title] = v;
  }
  keep(); render();
});
$('list').addEventListener('change', (e) => {
  const k = e.target.dataset.key;
  if (!k) return;
  if (e.target.checked) state.ticked[k] = true; else delete state.ticked[k];
  e.target.closest('li').classList.toggle('done', e.target.checked);
  keep();
});
$('untick').onclick = () => { state.ticked = {}; keep(); render(); };
$('copy').onclick = async () => {
  if (!lastList) return;
  const text = shoppingText(lastList, 'Shopping list');
  try { await navigator.clipboard.writeText(text); $('copied').textContent = 'Copied. Paste it into WhatsApp or Notes.'; }
  catch { $('copied').textContent = 'Copying is blocked here; select the list and copy it by hand.'; }
};
$('reset').onclick = () => { $('recipes').value = SAMPLE_RECIPES; $('pantry').value = SAMPLE_PANTRY; $('packs').value = SAMPLE_PACKS; state.overrides = {}; state.off = {}; save(); keep(); render(); };
$('clear').onclick = () => { $('recipes').value = ''; save(); render(); $('recipes').focus(); };

render();
