// Units, conversions and kitchen-friendly number formatting.
// Every measurable amount is reduced to a base: grams (mass) or millilitres (volume).
// Everything else (pieces, cloves, pinches, bunches...) is a count of that unit and only
// adds up with the same unit.

// Spoons and cups are the 5 ml / 15 ml / 240 ml measures used by Indian and US recipes alike
// (a metric cup is 250 ml; the 4% difference is below what anyone measures by eye).
export const UNITS = {
  tsp: { dim: 'volume', base: 5, one: 'tsp', many: 'tsp', family: 'spoon' },
  tbsp: { dim: 'volume', base: 15, one: 'tbsp', many: 'tbsp', family: 'spoon' },
  cup: { dim: 'volume', base: 240, one: 'cup', many: 'cups', family: 'spoon' },
  ml: { dim: 'volume', base: 1, one: 'ml', many: 'ml', family: 'metric' },
  l: { dim: 'volume', base: 1000, one: 'l', many: 'l', family: 'metric' },
  floz: { dim: 'volume', base: 29.5735, one: 'fl oz', many: 'fl oz', family: 'us' },
  pint: { dim: 'volume', base: 473.176, one: 'pint', many: 'pints', family: 'us' },
  quart: { dim: 'volume', base: 946.353, one: 'quart', many: 'quarts', family: 'us' },
  gallon: { dim: 'volume', base: 3785.41, one: 'gallon', many: 'gallons', family: 'us' },
  mg: { dim: 'mass', base: 0.001, one: 'mg', many: 'mg', family: 'metric' },
  g: { dim: 'mass', base: 1, one: 'g', many: 'g', family: 'metric' },
  kg: { dim: 'mass', base: 1000, one: 'kg', many: 'kg', family: 'metric' },
  oz: { dim: 'mass', base: 28.3495, one: 'oz', many: 'oz', family: 'us' },
  lb: { dim: 'mass', base: 453.592, one: 'lb', many: 'lb', family: 'us' },
};

// Count units: [singular, plural]. 'piece' is shown with no unit word ("3 onions").
export const COUNTS = {
  piece: ['', ''], clove: ['clove', 'cloves'], can: ['can', 'cans'], packet: ['packet', 'packets'],
  pinch: ['pinch', 'pinches'], dash: ['dash', 'dashes'], sprig: ['sprig', 'sprigs'], bunch: ['bunch', 'bunches'],
  handful: ['handful', 'handfuls'], slice: ['slice', 'slices'], stick: ['stick', 'sticks'], inch: ['inch', 'inches'],
  pod: ['pod', 'pods'], bulb: ['bulb', 'bulbs'], head: ['head', 'heads'], drop: ['drop', 'drops'],
  jar: ['jar', 'jars'], bottle: ['bottle', 'bottles'], cube: ['cube', 'cubes'], stalk: ['stalk', 'stalks'],
  strand: ['strand', 'strands'], sheet: ['sheet', 'sheets'], katori: ['katori', 'katoris'], glass: ['glass', 'glasses'],
};

const ALIASES = {
  tsp: 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', t: 'tsp', 'tea spoon': 'tsp', 'tea spoons': 'tsp',
  tbsp: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp', tblsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', T: 'tbsp', 'table spoon': 'tbsp', 'table spoons': 'tbsp',
  cup: 'cup', cups: 'cup', c: 'cup',
  ml: 'ml', mls: 'ml', millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml', cc: 'ml',
  l: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', lit: 'l',
  'fl oz': 'floz', 'fl. oz': 'floz', 'fl.oz': 'floz', floz: 'floz', 'fluid ounce': 'floz', 'fluid ounces': 'floz',
  pint: 'pint', pints: 'pint', pt: 'pint', quart: 'quart', quarts: 'quart', qt: 'quart', gallon: 'gallon', gallons: 'gallon', gal: 'gallon',
  mg: 'mg', g: 'g', gm: 'g', gms: 'g', gr: 'g', gram: 'g', grams: 'g', gramme: 'g', grammes: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  pc: 'piece', pcs: 'piece', piece: 'piece', pieces: 'piece', no: 'piece', nos: 'piece', number: 'piece', numbers: 'piece',
  tin: 'can', tins: 'can', pack: 'packet', packs: 'packet', pkt: 'packet', pkts: 'packet', sachet: 'packet', sachets: 'packet',
  cm: 'inch', // converted: 1 inch = 2.5 cm, see parseUnit
};
for (const [k, [one, many]] of Object.entries(COUNTS)) if (one) { ALIASES[one] = k; ALIASES[many] = k; }

const UNIT_WORDS = Object.keys(ALIASES).sort((a, b) => b.length - a.length);

// Reads a unit at the start of `s`. Returns { unit, rest, scale } or null.
// `scale` converts the amount when the alias is a fraction of the canonical unit (cm -> inch).
export function parseUnit(s) {
  for (const word of UNIT_WORDS) {
    if (s.length < word.length) continue;
    const head = s.slice(0, word.length);
    // single-letter t/T/c only as exact case; everything else case-insensitive
    const match = word.length === 1 ? head === word : head.toLowerCase() === word.toLowerCase();
    if (!match) continue;
    const after = s.slice(word.length);
    if (/^[a-z]/i.test(after)) continue; // "garlic" must not read as "g" + "arlic"
    const rest = after.replace(/^\.(?=\s|$)/, '').replace(/^\s+/, '');
    if (word.length === 1 && word !== 'g' && word !== 'l' && rest === '') continue;
    return { unit: ALIASES[word], rest, scale: word === 'cm' ? 0.4 : 1 };
  }
  return null;
}

export const isMeasurable = (unit) => unit in UNITS;

// Base amount (g or ml) of `qty` of a measurable unit.
export const toBase = (qty, unit) => qty * UNITS[unit].base;

// ---------- number formatting ----------

const FRAC_GLYPH = { '1/8': '⅛', '1/4': '¼', '1/3': '⅓', '1/2': '½', '2/3': '⅔', '3/4': '¾' };
const FRACS = [[0, 1], [1, 8], [1, 4], [1, 3], [1, 2], [2, 3], [3, 4], [1, 1]];

// Nearest kitchen fraction: 2.31 -> "2¼". `minEighth` allows ⅛ (only useful under 1 tsp/cup).
export function fraction(v, { eighths = false } = {}) {
  let whole = Math.floor(v + 1e-9);
  const rest = v - whole;
  let best = null;
  for (const [n, d] of FRACS) {
    if (d === 8 && !(eighths && whole === 0)) continue;
    const err = Math.abs(rest - n / d);
    if (!best || err < best.err - 1e-12) best = { n, d, err };
  }
  if (best.n === best.d) { whole += 1; best = { n: 0, d: 1 }; }
  const value = whole + best.n / best.d;
  const glyph = best.n ? FRAC_GLYPH[`${best.n}/${best.d}`] : '';
  return { value, text: whole && glyph ? `${whole}${glyph}` : glyph || String(whole) };
}

// Rounds metric amounts to steps a scale or jug can actually show.
export function niceMetric(v, up = false) {
  const step = v < 10 ? 0.5 : v < 50 ? 1 : v < 250 ? 5 : v < 1000 ? 10 : 50;
  const r = (up ? Math.ceil(v / step - 1e-9) : Math.round(v / step)) * step;
  return r || step;
}

export const trim = (n) => String(Math.round(n * 1000) / 1000);

// ---------- choosing the unit to show ----------
// system: 'original' keeps the unit family the recipe used, 'metric' shows g/ml (spoons stay
// spoons below ¼ cup because metric kitchens use 5/15 ml spoons), 'us' shows cups/spoons and oz/lb.

export function presentMeasure(base, dim, origUnit, system, { up = false } = {}) {
  const fam = origUnit ? UNITS[origUnit].family : 'metric';
  if (dim === 'mass') {
    if (system === 'us' || (system === 'original' && fam === 'us')) return massUS(base, up);
    return massMetric(base, up);
  }
  if (system === 'us') return spoonCup(base);
  if (system === 'metric') return base < 60 ? spoonCup(base) : volMetric(base, up);
  if (fam === 'spoon') return spoonCup(base);
  if (fam === 'us') return base >= 470 ? usLarge(base) : spoonCup(base);
  return volMetric(base, up);
}

function massMetric(g, up) {
  if (g < 0.5) return [{ qty: Math.round(g * 1000), unit: 'mg', text: `${Math.round(g * 1000)} mg` }];
  const r = niceMetric(g, up);
  if (r >= 1000) { const kg = r / 1000; return [{ qty: kg, unit: 'kg', text: `${trim(kg)} kg` }]; }
  return [{ qty: r, unit: 'g', text: `${trim(r)} g` }];
}

function volMetric(ml, up) {
  const r = niceMetric(ml, up);
  if (r >= 1000) { const l = r / 1000; return [{ qty: l, unit: 'l', text: `${trim(l)} l` }]; }
  return [{ qty: r, unit: 'ml', text: `${trim(r)} ml` }];
}

function massUS(g, up) {
  const oz = g / UNITS.oz.base;
  if (oz >= 16) {
    const f = fraction(up ? Math.ceil(oz / 4) / 4 : oz / 16);
    return [{ qty: f.value, unit: 'lb', text: `${f.text} lb` }];
  }
  const f = fraction(up ? Math.ceil(oz * 4) / 4 : oz);
  if (f.value === 0) return [{ qty: 0.125, unit: 'oz', text: '⅛ oz' }];
  return [{ qty: f.value, unit: 'oz', text: `${f.text} oz` }];
}

function usLarge(ml) {
  const qt = ml / UNITS.quart.base;
  const f = fraction(qt);
  return [{ qty: f.value, unit: 'quart', text: `${f.text} ${f.value > 1 ? 'quarts' : 'quart'}` }];
}

// Spoons and cups: under 1 tbsp -> tsp, under ¼ cup -> tbsp, otherwise cups; a cup amount that
// no fraction fits within 6% becomes "1 cup + 2 tbsp" so nobody has to guess what 1.12 cups means.
export function spoonCup(ml) {
  if (ml < 0.6) return [{ qty: 1, unit: 'pinch', text: 'a pinch' }];
  if (ml < 14.5) {
    const f = fraction(ml / 5, { eighths: true });
    return [{ qty: f.value, unit: 'tsp', text: `${f.text} tsp` }];
  }
  if (ml < 59) {
    // halves of a tablespoon are easy; "3⅓ tbsp" is better said as "3 tbsp + 1 tsp"
    const f = fraction(ml / 15);
    const rest = f.value - Math.floor(f.value);
    if (rest === 0 || rest === 0.5) return [{ qty: f.value, unit: 'tbsp', text: `${f.text} tbsp` }];
    const whole = Math.floor(ml / 15 + 1e-9);
    const t = fraction((ml - whole * 15) / 5, { eighths: true });
    if (t.value >= 3) return [{ qty: whole + 1, unit: 'tbsp', text: `${whole + 1} tbsp` }];
    if (t.value === 0) return [{ qty: whole, unit: 'tbsp', text: `${whole} tbsp` }];
    return [{ qty: whole, unit: 'tbsp', text: `${whole} tbsp` }, { qty: t.value, unit: 'tsp', text: `${t.text} tsp` }];
  }
  const cups = ml / 240;
  const f = fraction(cups);
  if (Math.abs(f.value - cups) / cups <= 0.06) return [{ qty: f.value, unit: 'cup', text: `${f.text} ${f.value > 1 ? 'cups' : 'cup'}` }];
  const quarters = Math.floor(cups * 4 + 1e-9) / 4;
  const restMl = ml - quarters * 240;
  const q = fraction(quarters);
  const parts = [{ qty: quarters, unit: 'cup', text: `${q.text} ${quarters > 1 ? 'cups' : 'cup'}` }];
  return parts.concat(spoonCup(restMl).map((p) => (p.unit === 'pinch' ? null : p)).filter(Boolean));
}

// Count units: quarters below 1, halves below 10, whole numbers above. `whole` forces integers
// (eggs), never rounding a needed item down to zero.
export function presentCount(n, unit, { whole = false, up = false } = {}) {
  let v;
  if (whole) v = Math.max(1, up ? Math.ceil(n - 1e-9) : Math.round(n));
  else if (up) v = n < 1 ? Math.ceil(n * 4) / 4 : n < 10 ? Math.ceil(n * 2) / 2 : Math.ceil(n);
  else if (n < 1) v = Math.max(0.25, Math.round(n * 4) / 4);
  else if (n < 10) v = Math.round(n * 2) / 2;
  else v = Math.round(n);
  const f = fraction(v);
  const [one, many] = COUNTS[unit] || [unit, unit];
  const word = v > 1 ? many : one;
  return { qty: v, unit, text: word ? `${f.text} ${word}` : f.text };
}
