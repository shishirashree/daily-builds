import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRecipes } from '../src/parse.js';
import { scaleRecipe } from '../src/scale.js';
import { buildShoppingList, shoppingText } from '../src/shopping.js';
import { canonical } from '../src/foods.js';

const list = (text, opts = {}) => buildShoppingList(parseRecipes(text).map((r) => scaleRecipe(r, r.serves)), opts);
const flat = (l) => Object.fromEntries(l.aisles.flatMap((a) => a.items.map((i) => [i.name, i.amount])));

test('synonyms land on one line: curd/yogurt, jeera/cumin seeds, maida/flour', () => {
  for (const [a, b] of [['curd', 'plain yogurt'], ['jeera', 'cumin seeds'], ['maida', 'all purpose flour'], ['Green Chillies', 'hari mirch'], ['cilantro', 'fresh coriander leaves'], ['aloo', 'potatoes']]) {
    assert.equal(canonical(a).key, canonical(b).key, `${a} = ${b}`);
  }
  const l = list('# A\nServes 1\n1 cup curd\n# B\nServes 1\n100 ml yogurt');
  assert.deepEqual(flat(l), { 'Yogurt (curd)': '360 g' }); // 340 ml at 1.03 g/ml = 350.2 g, rounded up
});

test('cups of a dry good are added to grams of it', () => {
  const l = list('# A\nServes 1\n1 cup toor dal\n# B\nServes 1\n250 g toor dal');
  assert.deepEqual(flat(l), { 'Toor dal': '450 g' }); // 192 g + 250 g, rounded up
  assert.equal(l.aisles[0].items[0].approx, true);
});

test('counted produce joins weighed produce; counts alone get a weight hint', () => {
  assert.deepEqual(flat(list('# A\nServes 1\n2 onions\n# B\nServes 1\n200 g onion')), { Onions: '500 g' });
  const l = list('Serves 1\n3 tomatoes');
  assert.equal(flat(l).Tomatoes, '3');
  assert.deepEqual(l.aisles[0].items[0].hints, ['≈ 300 g if buying by weight']);
});

test('cans with a size add up by weight; water is left off', () => {
  const l = list('Serves 1\n2 cans (400 g) chickpeas\n3 cups water');
  assert.deepEqual(flat(l), { Chickpea: '800 g' });
  assert.deepEqual(l.skipped, ['Water']);
});

test('to-taste lines stay on the list without inventing an amount', () => {
  const l = list('# A\nServes 1\nSalt to taste\n# B\nServes 1\n1 tsp salt');
  const salt = l.aisles[0].items[0];
  assert.equal(salt.amount, '1 tsp');
  assert.equal(salt.also, 'to taste');
  assert.deepEqual(salt.uses, ['A', 'B']);
});

test('pantry: plain names are covered, amounts are subtracted in any unit', () => {
  const l = list('Serves 1\n2 tsp salt\n1 kg basmati rice\n5 tbsp ghee\n4 onions', { pantry: 'salt\nbasmati rice 400 g\nghee 2 tbsp\nonions 1 kg' });
  assert.deepEqual(flat(l), { 'Basmati rice': '600 g', Ghee: '41 g' });
  assert.deepEqual(l.have.map((h) => h.name).sort(), ['Onions', 'Salt']);
});

test('pantry in cups subtracts from grams via density', () => {
  const l = list('Serves 1\n500 g toor dal', { pantry: 'toor dal 1 cup' });
  assert.deepEqual(flat(l), { 'Toor dal': '310 g' });
});

test('pack sizes round up to whole packs', () => {
  const l = list('Serves 1\n1.2 l milk\n9 eggs\n150 g butter', { packs: 'milk 500 ml\neggs 6\nbutter 100 g' });
  const buy = Object.fromEntries(l.aisles.flatMap((a) => a.items.map((i) => [i.name, i.buy?.text])));
  assert.deepEqual(buy, { Milk: '3 × 500 ml', Eggs: '2 × pack of 6', Butter: '2 × 100 g' });
});

test('bad pantry and pack lines are reported with line numbers', () => {
  const l = list('Serves 1\n1 l milk', { packs: 'milk\n0 g butter' });
  assert.deepEqual(l.errors.map((e) => `${e.where}:${e.line}`).sort(), ['pack sizes:1', 'pack sizes:2']);
});

test('aisles are grouped in shop order and text is shareable', () => {
  const l = list(readFileSync(new URL('../samples/week.txt', import.meta.url), 'utf8'));
  assert.deepEqual(l.aisles.map((a) => a.name), ['Vegetables & fruit', 'Dairy & eggs', 'Rice, dals, flour & nuts', 'Spices & masalas', 'Oil & ghee', 'Baking & sweet']);
  const t = shoppingText(l, 'For Sunday');
  assert.match(t, /^For Sunday\n\n\*Vegetables & fruit\*\n- Bananas: 2/);
  assert.match(t, /- Cumin seeds \(jeera\): 2 tsp/);
});
