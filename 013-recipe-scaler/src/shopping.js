// Merges the scaled ingredients of several recipes into one shopping list:
//  - same ingredient under different names ("curd" + "yogurt", "jeera" + "cumin seeds") is one line
//  - cups of a dry ingredient are converted to grams so they add to grams from another recipe
//  - counted produce ("2 onions") adds to weighed produce ("300 g onions") via a typical piece weight
//  - what's already in the pantry is subtracted, and pack sizes turn amounts into packs to buy
//  - lines are grouped by shop aisle; water is left off.

import { UNITS, COUNTS, presentMeasure, presentCount, parseUnit, toBase } from './units.js';
import { canonical, aisleOf, AISLES, densityOf, isLiquid, pieceGrams, isWhole, isWater } from './foods.js';
import { parseIngredient, readAmount, RecipeError } from './parse.js';
import { scaledAmount, WHOLE_UNITS } from './scale.js';

// totals: { mass: {lo,hi}, volume: {lo,hi}, counts: { unit: {lo,hi} }, loose: bool }
const empty = () => ({ mass: null, volume: null, counts: {}, loose: false });
function add(slot, lo, hi) {
  const s = slot || { lo: 0, hi: 0 };
  s.lo += lo; s.hi += hi ?? lo;
  return s;
}

function addAmount(t, a) {
  if (!a) { t.loose = true; return; }
  if (a.dim === 'count' && a.pack && a.pack.unit in UNITS) {
    // "2 cans (400 g)" -> 800 g
    const each = toBase(a.pack.qty, a.pack.unit);
    const dim = UNITS[a.pack.unit].dim;
    t[dim] = add(t[dim], a.lo * each, (a.hi ?? a.lo) * each);
  } else if (a.dim === 'count') {
    t.counts[a.unit] = add(t.counts[a.unit], a.lo, a.hi);
  } else {
    t[a.dim] = add(t[a.dim], a.lo, a.hi);
  }
}

// Brings mixed dimensions of one ingredient together where kitchen tables allow it.
export function consolidate(key, t) {
  const out = { mass: t.mass && { ...t.mass }, volume: t.volume && { ...t.volume }, counts: {}, loose: t.loose, approx: false, pieces: null };
  for (const [u, v] of Object.entries(t.counts)) out.counts[u] = { ...v };
  const d = densityOf(key);
  if (d && out.mass && out.volume) {
    if (isLiquid(key)) { out.volume = add(out.volume, out.mass.lo / d, out.mass.hi / d); out.mass = null; }
    else { out.mass = add(out.mass, out.volume.lo * d, out.volume.hi * d); out.volume = null; }
    out.approx = true;
  } else if (d && out.volume && !isLiquid(key) && out.volume.hi * d >= 50) {
    // dry goods are sold by weight: "3 cups toor dal" -> about 575 g (spoonfuls of spice stay spoonfuls)
    out.mass = { lo: out.volume.lo * d, hi: out.volume.hi * d };
    out.fromVolume = out.volume;
    out.volume = null;
    out.approx = true;
  }
  for (const [u, v] of Object.entries(out.counts)) {
    const g = pieceGrams(key, u);
    if (!g) continue;
    if (out.mass) {
      out.mass = add(out.mass, v.lo * g, v.hi * g);
      delete out.counts[u];
      out.approx = true;
    } else if (u === 'piece') {
      out.pieces = { lo: v.lo * g, hi: v.hi * g }; // "≈ 600 g" hint for buying by weight
    }
  }
  return out;
}

const hasAny = (t) => t.mass || t.volume || Object.keys(t.counts).length;

function subtract(key, need, have) {
  // pantry with no amount ("salt") means: have plenty
  if (!hasAny(have)) return { left: null, covered: true, unmatched: false };
  // pantry written in other units than the list: bring it to the list's units first
  have = { ...have, counts: { ...have.counts } };
  const d = densityOf(key);
  if (d && have.volume && !need.volume && need.mass) { have.mass = add(have.mass ? { ...have.mass } : null, have.volume.lo * d, have.volume.hi * d); have.volume = null; }
  if (d && have.mass && !need.mass && need.volume) { have.volume = add(have.volume ? { ...have.volume } : null, have.mass.lo / d, have.mass.hi / d); have.mass = null; }
  for (const [u, v] of Object.entries(have.counts)) {
    const g = pieceGrams(key, u);
    if (g && need.mass && !need.counts[u]) { have.mass = add(have.mass ? { ...have.mass } : null, v.lo * g, v.hi * g); delete have.counts[u]; }
  }
  const left = { mass: need.mass && { ...need.mass }, volume: need.volume && { ...need.volume }, counts: {}, loose: false };
  for (const [u, v] of Object.entries(need.counts)) {
    const g = pieceGrams(key, u);
    // "4 onions" needed, "1 kg onions" in the pantry: compare by weight
    if (g && have.mass && !have.counts[u]) left.mass = add(left.mass, v.lo * g, v.hi * g);
    else left.counts[u] = { ...v };
  }
  let unmatched = false;
  const take = (slot, h) => {
    if (!h) return slot;
    if (!slot) { unmatched = true; return slot; }
    const lo = slot.lo - h.lo, hi = slot.hi - h.lo;
    return hi <= 1e-9 ? null : { lo: Math.max(0, lo), hi };
  };
  left.mass = take(left.mass, have.mass);
  left.volume = take(left.volume, have.volume);
  for (const [u, v] of Object.entries(have.counts)) left.counts[u] = take(left.counts[u], v) ?? undefined;
  for (const u of Object.keys(left.counts)) if (!left.counts[u]) delete left.counts[u];
  return { left, covered: !hasAny(left), unmatched };
}

function describe(key, t, system) {
  const parts = [];
  const range = (slot, fn) => {
    const lo = fn(slot.lo), hi = fn(slot.hi);
    return lo === hi ? lo : `${lo} – ${hi}`;
  };
  if (t.mass) parts.push(range(t.mass, (v) => presentMeasure(v, 'mass', null, system, { up: true }).map((p) => p.text).join(' + ')));
  // liquids in ml/l; anything else measured by volume (herbs, spices) stays in spoons and cups
  if (t.volume) parts.push(range(t.volume, (v) => presentMeasure(v, 'volume', isLiquid(key) ? null : 'cup', isLiquid(key) ? system : 'original', { up: true }).map((p) => p.text).join(' + ')));
  for (const [u, v] of Object.entries(t.counts)) {
    const whole = isWhole(key) || WHOLE_UNITS.has(u);
    const lo = presentCount(v.lo, u, { whole, up: true });
    const hi = presentCount(v.hi, u, { whole, up: true });
    let text = lo.qty === hi.qty ? lo.text : `${lo.text.split(' ')[0]}–${hi.text}`;
    if (u === 'piece') text = text.trim();
    parts.push(text);
  }
  return parts.join(' + ');
}

// Parses "name qty unit" or "qty unit name" lines (pantry and pack sizes).
export function parseStockLines(text) {
  const items = [];
  const errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) return;
    try {
      const ing = parseIngredient(line);
      if (!ing) return;
      items.push({ ...ing, key: canonical(ing.name).key, line: i + 1 });
    } catch (e) {
      if (!(e instanceof RecipeError)) throw e;
      errors.push({ line: i + 1, message: e.message });
    }
  });
  return { items, errors };
}

function stockTotals(items) {
  const map = new Map();
  for (const it of items) {
    const t = map.get(it.key) || empty();
    addAmount(t, scaledAmount(it, 1));
    map.set(it.key, t);
  }
  return map;
}

// Pack sizes: "milk 500 ml" -> buy whole 500 ml packs.
function packPlan(key, left, pack) {
  if (!pack || !left) return null;
  let need, size, label;
  if (pack.qty == null) return null;
  if (pack.unit in UNITS) {
    const dim = UNITS[pack.unit].dim;
    size = toBase(pack.qty, pack.unit);
    let slot = left[dim];
    if (!slot && dim === 'mass' && left.volume && densityOf(key)) slot = { hi: left.volume.hi * densityOf(key) };
    if (!slot && dim === 'volume' && left.mass && densityOf(key)) slot = { hi: left.mass.hi / densityOf(key) };
    if (!slot) return null;
    need = slot.hi;
    label = `${trimNum(pack.qty)} ${UNITS[pack.unit].one}`;
  } else {
    const slot = left.counts[pack.unit];
    if (!slot) return null;
    need = slot.hi;
    size = pack.qty;
    const [one, many] = COUNTS[pack.unit] || ['', ''];
    label = `pack of ${trimNum(pack.qty)}${many ? ' ' + (pack.qty > 1 ? many : one) : ''}`;
  }
  const n = Math.max(1, Math.ceil(need / size - 1e-9));
  return { packs: n, text: `${n} × ${label}`, spare: n * size - need, size };
}
const trimNum = (n) => String(Math.round(n * 1000) / 1000);

// recipes: [{ title, lines }] from scaleRecipe. Returns { aisles: [{ name, items }], have, skipped, errors }.
export function buildShoppingList(scaled, { system = 'metric', pantry = '', packs = '' } = {}) {
  const groups = new Map();
  for (const r of scaled) {
    for (const line of r.lines) {
      const { key, display } = canonical(line.ing.name);
      if (!groups.has(key)) groups.set(key, { key, name: display, totals: empty(), uses: [], notes: new Set() });
      const g = groups.get(key);
      addAmount(g.totals, line.amount);
      if (!g.uses.includes(r.title)) g.uses.push(r.title);
      if (line.ing.note && !line.amount) g.notes.add(line.ing.note);
    }
  }
  const p = parseStockLines(pantry);
  const k = parseStockLines(packs);
  const pantryTotals = stockTotals(p.items);
  const packOf = new Map(k.items.map((it) => [it.key, { qty: it.qty, unit: it.unit }]));
  const errors = [...p.errors.map((e) => ({ ...e, where: 'pantry' })), ...k.errors.map((e) => ({ ...e, where: 'pack sizes' }))];
  for (const it of k.items) if (it.qty == null) errors.push({ line: it.line, where: 'pack sizes', message: `"${it.raw}" needs a size, like "milk 500 ml"` });

  const byAisle = new Map(AISLES.map((a) => [a, []]));
  const have = [];
  const skipped = [];
  for (const g of groups.values()) {
    if (isWater(g.key)) { skipped.push(g.name); continue; }
    const need = consolidate(g.key, g.totals);
    let left = need;
    let note = '';
    if (pantryTotals.has(g.key)) {
      const haveT = consolidate(g.key, pantryTotals.get(g.key));
      const res = subtract(g.key, need, haveT);
      if (res.covered || (!hasAny(need) && need.loose)) {
        have.push({ name: g.name, amount: hasAny(need) ? describe(g.key, need, system) + (need.loose ? ', plus some to taste' : '') : [...g.notes].join(', ') || 'as needed', uses: g.uses });
        continue;
      }
      left = res.left;
      note = res.unmatched ? `you have ${describe(g.key, haveT, system)}, check it covers this` : `after the ${describe(g.key, haveT, system)} you have`;
    }
    const amount = hasAny(left) ? describe(g.key, left, system) : '';
    const hints = [];
    if (left.pieces && left.mass == null && g.key !== 'egg') hints.push(`≈ ${presentMeasure(left.pieces.hi, 'mass', null, 'metric', { up: true })[0].text} if buying by weight`);
    if (left.fromVolume) hints.push(`= ${presentMeasure(left.fromVolume.hi, 'volume', 'cup', 'us').map((x) => x.text).join(' + ')}`);
    if (note) hints.push(note);
    const plan = packPlan(g.key, left, packOf.get(g.key));
    byAisle.get(aisleOf(g.key)).push({
      key: g.key, name: g.name,
      amount: amount || [...g.notes].join(', ') || 'as needed',
      also: amount && left.loose ? [...g.notes].join(', ') || 'plus some to taste' : '',
      approx: !!left.approx, hints, buy: plan, uses: g.uses,
    });
  }
  const aisles = [...byAisle].filter(([, items]) => items.length)
    .map(([name, items]) => ({ name, items: items.sort((a, b) => a.name.localeCompare(b.name)) }));
  return { aisles, have, skipped, errors, count: aisles.reduce((n, a) => n + a.items.length, 0) };
}

// Plain text for pasting into WhatsApp/Notes.
export function shoppingText(list, title = 'Shopping list') {
  const out = [`${title}`];
  for (const a of list.aisles) {
    out.push('', `*${a.name}*`);
    for (const it of a.items) {
      const amt = it.buy ? `${it.amount} → buy ${it.buy.text}` : `${it.approx ? '≈ ' : ''}${it.amount}`;
      out.push(`- ${it.name}: ${amt}${it.also ? ` (${it.also})` : ''}`);
    }
  }
  if (list.have.length) out.push('', `Already have: ${list.have.map((h) => h.name).join(', ')}`);
  return out.join('\n');
}

export { readAmount, parseUnit };
