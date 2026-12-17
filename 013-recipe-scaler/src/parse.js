// Reads recipes written the way people actually write them:
//
//   # Dal tadka
//   Serves 4
//   1 cup toor dal, washed
//   1½ tsp salt
//   2-3 green chillies, slit
//   Paneer - 200 gm            (Indian "name - amount" style)
//   1 can (400 g) tomatoes
//   Salt to taste
//   Method:                    (everything after this is ignored until the next "# title")
//
// Each ingredient becomes { qty, qtyMax, unit, pack, name, prep, note, raw, line }.

import { parseUnit } from './units.js';

const GLYPHS = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅕': 1 / 5, '⅙': 1 / 6 };
const G = Object.keys(GLYPHS).join('');
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5, quarter: 0.25, dozen: 12 };

export class RecipeError extends Error {}

// Reads one number at the start of s: 2, 2.5, 1/2, 1 1/2, 1½, 1 ½, ½, "one", "half", "a dozen".
export function readNumber(s) {
  let m;
  if ((m = s.match(new RegExp(`^(\\d+)\\s*([${G}])`)))) return { value: +m[1] + GLYPHS[m[2]], rest: s.slice(m[0].length) };
  if ((m = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)(?![\d.])/))) return frac(+m[2], +m[3], +m[1], s, m);
  if ((m = s.match(/^(\d+)\s*\/\s*(\d+)(?![\d.])/))) return frac(+m[1], +m[2], 0, s, m);
  if ((m = s.match(/^(\d+(?:\.\d+)?|\.\d+)/))) return { value: parseFloat(m[1]), rest: s.slice(m[0].length) };
  if ((m = s.match(new RegExp(`^([${G}])`)))) return { value: GLYPHS[m[1]], rest: s.slice(1) };
  if ((m = s.match(/^(a\s+dozen|half\s+a\s+dozen)\b/i))) return { value: /half/i.test(m[1]) ? 6 : 12, rest: s.slice(m[0].length) };
  if ((m = s.match(/^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter)\b/i))) {
    return { value: WORDS[m[1].toLowerCase()], rest: s.slice(m[0].length), word: true };
  }
  return null;
}

function frac(n, d, whole, s, m) {
  if (d === 0) throw new RecipeError(`"${m[0]}" divides by zero`);
  return { value: whole + n / d, rest: s.slice(m[0].length) };
}

// Quantity (optionally a range) followed by a unit: "2-3 tbsp", "200g", "1 1/2 cups", "a pinch of".
export function readAmount(s) {
  const first = readNumber(s);
  if (!first) return null;
  let { value: qty, rest } = first;
  let qtyMax = null;
  const usFrac = rest.match(/^-(\d+)\/(\d+)(?![\d.])/); // US style "1-1/2 cups" means 1½
  if (usFrac && +usFrac[2] > +usFrac[1]) { qty += +usFrac[1] / +usFrac[2]; rest = rest.slice(usFrac[0].length); }
  const range = rest.match(/^\s*(?:-|–|—|to|or)\s*/i);
  if (range) {
    const second = readNumber(rest.slice(range[0].length));
    if (second && !second.word && second.value > qty) { qtyMax = second.value; rest = second.rest; }
  }
  // "half a cup", "a quarter cup": skip the filler article
  if (first.word && /^(half|quarter)$/i.test(s.match(/^\w+/)[0])) rest = rest.replace(/^\s+(a|an)\b/i, '');
  rest = rest.replace(/^\s+/, '');
  let pack = null;
  const readPack = () => {
    const pm = rest.match(/^\(([^)]*)\)\s*/);
    if (!pm) return;
    const inner = readNumber(pm[1].trim());
    const u = inner && parseUnit(inner.rest.trim());
    if (u && (u.unit in { g: 1, kg: 1, ml: 1, l: 1, oz: 1, lb: 1, floz: 1 })) {
      pack = { qty: inner.value, unit: u.unit };
      rest = rest.slice(pm[0].length);
    }
  };
  readPack(); // "1 (400 g) can tomatoes"
  let unit = null;
  const u = parseUnit(rest);
  if (u) {
    unit = u.unit;
    qty *= u.scale;
    if (qtyMax != null) qtyMax *= u.scale;
    rest = u.rest;
    if (!pack) readPack(); // "1 can (400 g) tomatoes"
    rest = rest.replace(/^of\s+/i, '');
  }
  return { qty, qtyMax, unit, pack, rest };
}

const NOTE_RE = /\s*[,-]?\s*\b(to taste|as needed|as required|as per taste|for frying|for deep frying|for garnish(?:ing)?|for greasing|for serving|optional|if needed|adjust to taste)\b\.?\s*$/i;
const METHOD_RE = /^(method|steps|instructions|directions|preparation|procedure|how to (make|cook|prepare)|notes?)\b[^a-z]*$/i;
const SERVES_RE = /^\(?\s*(?:serves|servings?|yield|makes|feeds|for)\s*[:\-–]?\s*(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+)?\s*([a-z][a-z ]*?)?\s*\)?\.?$/i;

// One ingredient line -> ingredient object, or null for a blank/header line.
export function parseIngredient(raw) {
  let s = raw.replace(/^\s*(?:[-*•·]|\u2022)\s+/, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  let note = '';
  const few = s.match(/^(a few|few|some|a little|little|a handful of few)\s+/i);
  if (few) { note = few[1].toLowerCase(); s = s.slice(few[0].length); }
  const nm = s.match(NOTE_RE);
  if (nm) { note = [note, nm[1].toLowerCase()].filter(Boolean).join(', '); s = s.slice(0, nm.index).trim(); }

  let amount = readAmount(s);
  let name;
  if (amount) {
    name = amount.rest;
    if (/^[.)]\s/.test(name) || /^[.)]$/.test(name)) return null; // "1. Heat oil" is a method step
  } else {
    // "Paneer - 200 gm", "Paneer: 200 g", "Paneer 200g"
    const sep = s.match(/^(.+?)\s*(?:\s[-–—]\s|:\s*)\s*(.+)$/);
    const tail = sep ? sep[2] : (s.match(/^(.+?)\s+((?:\d|[½¼¾⅓⅔⅛]).*)$/) || [])[2];
    const head = sep ? sep[1] : tail ? s.slice(0, s.length - tail.length).trim() : null;
    const ta = tail && readAmount(tail);
    if (ta && (ta.rest === '' || /^[(,]/.test(ta.rest))) {
      amount = ta;
      name = head + (ta.rest ? ' ' + ta.rest : '');
    } else if (sep && !readAmount(sep[2]) && NOTE_RE.test(' ' + sep[2])) {
      name = sep[1]; note = note || sep[2].toLowerCase().replace(/[.,]$/, '');
    } else {
      name = s;
    }
  }
  name = name.trim();
  let prep = '';
  const comma = commaOutsideParens(name);
  if (comma >= 0) { prep = name.slice(comma + 1).trim(); name = name.slice(0, comma).trim(); }
  name = name.replace(/^[-–:]\s*/, '').replace(/[-–:]\s*$/, '').trim();
  if (!name) {
    if (!amount) return null;
    throw new RecipeError(`"${raw.trim()}" has an amount but no ingredient name`);
  }
  if (amount && amount.qty <= 0) throw new RecipeError(`"${raw.trim()}" has a zero quantity`);
  const unit = amount ? amount.unit || 'piece' : null;
  return { raw: raw.trim(), qty: amount ? amount.qty : null, qtyMax: amount ? amount.qtyMax : null, unit, pack: amount ? amount.pack : null, name, prep, note };
}

function commaOutsideParens(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth = Math.max(0, depth - 1);
    else if (s[i] === ',' && depth === 0) return i;
  }
  return -1;
}

// Whole document -> [{ title, serves, servesUnit, make, ingredients, warnings, errors }].
// Problems never stop the other recipes from parsing: each one carries its own errors with line numbers.
export function parseRecipes(text) {
  const recipes = [];
  let cur = null;
  let inMethod = false;
  const start = (title, line) => {
    cur = { title, line, serves: null, servesUnit: '', make: null, ingredients: [], sections: [], errors: [], warnings: [] };
    recipes.push(cur);
    inMethod = false;
  };
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((rawLine, i) => {
    const n = i + 1;
    const line = rawLine.trim();
    if (!line || /^\/\//.test(line)) return;
    const h = line.match(/^#+\s*(.+)$/) || line.match(/^recipe\s*:\s*(.+)$/i);
    if (h) {
      let title = h[1].trim();
      const inl = title.match(/\s*[(\[]\s*(?:serves|for|makes)\s*(\d+(?:\.\d+)?)\s*([a-z ]*?)\s*[)\]]\s*$/i);
      start(inl ? title.slice(0, inl.index).trim() : title, n);
      if (inl && +inl[1] > 0) { cur.serves = +inl[1]; cur.servesUnit = inl[2].trim(); }
      return;
    }
    if (!cur) start(`Recipe ${recipes.length + 1}`, n);
    if (METHOD_RE.test(line)) { inMethod = true; return; }
    if (inMethod) return;
    const make = line.match(/^(?:make|scale to|cook for|target)\s*[:\-–]?\s*(\d+(?:\.\d+)?)\b/i);
    if (make) { if (+make[1] > 0) cur.make = +make[1]; else cur.errors.push({ line: n, message: `"${line}" must be above 0` }); return; }
    const sv = line.match(SERVES_RE);
    if (sv && +sv[1] <= 0) { cur.errors.push({ line: n, message: `"${line}": a recipe must serve at least a fraction of a person` }); return; }
    if (sv && cur.serves == null) { cur.serves = +sv[1]; cur.servesUnit = (sv[2] || '').trim().replace(/^(people|persons?|servings?|portions?)$/i, ''); return; }
    if (/^ingredients?\s*:?$/i.test(line)) return;
    if (/^(for (the )?)?[a-z][\w '&-]*:$/i.test(line)) { cur.sections.push(line.slice(0, -1)); return; }
    try {
      const ing = parseIngredient(rawLine);
      if (!ing) { if (/^\d+[.)]\s/.test(line)) inMethod = true; return; }
      ing.line = n;
      cur.ingredients.push(ing);
    } catch (e) {
      if (!(e instanceof RecipeError)) throw e;
      cur.errors.push({ line: n, message: e.message });
    }
  });
  for (const r of recipes) {
    if (r.serves == null) { r.serves = 1; r.servesUnit = 'batch'; r.warnings.push('No "Serves N" line, so this is treated as 1 batch.'); }
    if (!r.ingredients.length && !r.errors.length) r.warnings.push('No ingredients found.');
  }
  return recipes.filter((r) => r.ingredients.length || r.errors.length || r.title !== `Recipe ${recipes.indexOf(r) + 1}`);
}
