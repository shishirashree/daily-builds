// Scales a parsed recipe to a new number of servings and writes every amount the way a cook
// would measure it: "2¼ cups", "1 cup + 2 tbsp", "350 g", "3 eggs", never "2.3125 cups".

import { UNITS, COUNTS, isMeasurable, toBase, presentMeasure, presentCount, fraction } from './units.js';
import { canonical, isWhole, isSeasoning, isLeavening, pluralWord, singular } from './foods.js';

// Seasonings scale more gently than bulk ingredients when you multiply a recipe: salt, chilli and
// whole spices taste stronger in a big pot (less evaporation, longer cooking). With `gentle`, the
// part of the increase above 1x is cut by 20% and the line says to finish to taste.
export const GENTLE = 0.8;

export function scaleFactor(serves, target) {
  if (!(serves > 0)) throw new RangeError('The recipe must serve a positive number');
  if (!(target > 0) || !Number.isFinite(target)) throw new RangeError('Servings to make must be a positive number');
  return target / serves;
}

// Amount of one ingredient after scaling, as base quantities. dim is 'mass' | 'volume' | 'count'.
export function scaledAmount(ing, factor, { gentle = false } = {}) {
  if (ing.qty == null) return null;
  const key = canonical(ing.name).key;
  const f = gentle && factor > 1 && isSeasoning(key) ? 1 + (factor - 1) * GENTLE : factor;
  const lo = ing.qty * f;
  const hi = ing.qtyMax != null ? ing.qtyMax * f : null;
  if (isMeasurable(ing.unit)) return { dim: UNITS[ing.unit].dim, unit: ing.unit, lo: toBase(lo, ing.unit), hi: hi == null ? null : toBase(hi, ing.unit), key, eased: f !== factor };
  return { dim: 'count', unit: ing.unit, lo, hi, key, eased: f !== factor, pack: ing.pack };
}

// Text for one amount: "2¼ cups", "2–3 green chillies" (count units include the name plural rule).
export function amountText(a, system = 'original', name = '') {
  if (a.dim === 'count') {
    const whole = isWhole(a.key) || WHOLE_UNITS.has(a.unit);
    const lo = presentCount(a.lo, a.unit, { whole });
    let text = lo.text;
    if (a.hi != null) {
      const hi = presentCount(a.hi, a.unit, { whole });
      if (hi.qty !== lo.qty) text = `${fraction(lo.qty).text}–${hi.text}`;
    }
    const n = a.hi != null ? presentCount(a.hi, a.unit, { whole }).qty : lo.qty;
    if (a.pack) text += ` (${packText(a.pack)})`;
    const exact = a.hi == null && Math.abs(lo.qty - a.lo) / a.lo > 0.1 ? Math.round(a.lo * 10) / 10 : null;
    return { text, name: a.unit === 'piece' ? nounFor(name, n) : name, exact };
  }
  const parts = presentMeasure(a.lo, a.dim, a.unit, system);
  let text = parts.map((p) => p.text).join(' + ');
  if (a.hi != null) {
    const hiParts = presentMeasure(a.hi, a.dim, a.unit, system);
    const hiText = hiParts.map((p) => p.text).join(' + ');
    if (hiText !== text) {
      // "1–1½ cups": drop the repeated unit from the low end when both share it
      const sameUnit = parts.length === 1 && hiParts.length === 1 && parts[0].unit === hiParts[0].unit;
      text = sameUnit ? `${parts[0].text.replace(/\s+\S+$/, '')}–${hiText}` : `${text} – ${hiText}`;
    }
  }
  return { text, name, exact: null };
}

export const WHOLE_UNITS = new Set(['can', 'packet', 'pinch', 'dash', 'drop', 'strand', 'jar', 'bottle', 'clove']);

const packText = (p) => `${p.qty} ${UNITS[p.unit].one}`;

// "onion" with 3 -> "onions"; "onions" with 1 -> "onion". Only the last word changes.
export function nounFor(name, n) {
  const m = name.match(/^(.*?)([A-Za-z]+)(\W*)$/);
  if (!m) return name;
  const [, head, last, tail] = m;
  const lower = last.toLowerCase();
  const one = singular(lower) === 'chilly' ? 'chilli' : singular(lower);
  let word = n > 1 ? (one === lower ? pluralWord(lower) : lower) : one;
  if (last[0] === last[0].toUpperCase()) word = word[0].toUpperCase() + word.slice(1);
  return head + word + tail;
}

// "Basmati rice" reads better mid-sentence as "basmati rice"; leave acronyms ("MSG") alone.
const softCase = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

// Scales a whole recipe. Returns lines ready to display plus notes a cook needs to see.
export function scaleRecipe(recipe, target, { system = 'original', gentle = false } = {}) {
  const factor = scaleFactor(recipe.serves, target);
  const notes = [];
  const lines = recipe.ingredients.map((ing) => {
    const a = scaledAmount(ing, factor, { gentle });
    if (!a) {
      const note = ing.note || 'as needed';
      const text = /^(a few|few|some|a little|little)\b/.test(note) ? `${note} ${ing.name}` : `${ing.name} ${note}`;
      return { ing, amount: null, text: text + (ing.prep ? `, ${ing.prep}` : ''), name: ing.name, unchanged: true };
    }
    const t = amountText(a, system, softCase(ing.name));
    let hint = '';
    if (t.exact != null) hint = `exactly ${t.exact}`;
    if (a.eased) hint = [hint, 'eased for a big batch; add more to taste'].filter(Boolean).join('; ');
    const extras = [ing.prep, ing.note].filter(Boolean).join(', ');
    return { ing, amount: a, qtyText: t.text, name: t.name, text: `${t.text} ${t.name}${extras ? ', ' + extras : ''}`, hint };
  });
  if (factor !== 1 && recipe.ingredients.some((i) => isLeavening(canonical(i.name).key)) && (factor >= 2 || factor <= 0.5)) {
    notes.push('Baked goods: bake a multiplied batter in several tins of the original size (or one tin of matching area), not one deeper tin; baking time does not scale with quantity.');
  }
  if (factor >= 3) notes.push('Cooking time does not scale with quantity. Brown onions and temper spices in batches if your pan is crowded.');
  if (gentle && lines.some((l) => l.amount?.eased)) notes.push(`Seasonings are scaled by ${(1 + (factor - 1) * GENTLE).toFixed(2)}x instead of ${factor.toFixed(2)}x: taste at the end and add the rest if needed.`);
  return { title: recipe.title, serves: recipe.serves, servesUnit: recipe.servesUnit, target, factor, lines, notes };
}

export function servesLabel(n, unit) {
  const f = fraction(n).text;
  if (!unit) return `${f} ${n === 1 ? 'serving' : 'servings'}`;
  if (unit === 'batch') return `${f} ${n === 1 ? 'batch' : 'batches'}`;
  return `${f} ${n === 1 ? singular(unit) : unit}`;
}

export { COUNTS };
