import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIngredient, parseRecipes, readNumber } from '../src/parse.js';

const pick = (s) => { const i = parseIngredient(s); return i && { qty: i.qty, qtyMax: i.qtyMax, unit: i.unit, name: i.name, prep: i.prep, note: i.note }; };

test('numbers: fractions, unicode, mixed, words', () => {
  assert.equal(readNumber('1 1/2 cups').value, 1.5);
  assert.equal(readNumber('1½ tsp').value, 1.5);
  assert.equal(readNumber('¾ cup').value, 0.75);
  assert.equal(readNumber('.5 kg').value, 0.5);
  assert.equal(readNumber('a dozen eggs').value, 12);
  assert.equal(readNumber('two onions').value, 2);
  assert.throws(() => readNumber('1/0 cup'), /divides by zero/);
});

test('common ingredient line shapes', () => {
  assert.deepEqual(pick('1 cup toor dal, washed'), { qty: 1, qtyMax: null, unit: 'cup', name: 'toor dal', prep: 'washed', note: '' });
  assert.deepEqual(pick('2-3 green chillies, slit'), { qty: 2, qtyMax: 3, unit: 'piece', name: 'green chillies', prep: 'slit', note: '' });
  assert.deepEqual(pick('2 to 3 cups water'), { qty: 2, qtyMax: 3, unit: 'cup', name: 'water', prep: '', note: '' });
  assert.deepEqual(pick('200g paneer'), { qty: 200, qtyMax: null, unit: 'g', name: 'paneer', prep: '', note: '' });
  assert.deepEqual(pick('a pinch of hing'), { qty: 1, qtyMax: null, unit: 'pinch', name: 'hing', prep: '', note: '' });
  assert.deepEqual(pick('half a cup milk'), { qty: 0.5, qtyMax: null, unit: 'cup', name: 'milk', prep: '', note: '' });
  assert.deepEqual(pick('1-1/2 cups flour'), { qty: 1.5, qtyMax: null, unit: 'cup', name: 'flour', prep: '', note: '' });
  assert.deepEqual(pick('- 4 cloves garlic, crushed'), { qty: 4, qtyMax: null, unit: 'clove', name: 'garlic', prep: 'crushed', note: '' });
});

test('Indian "name - amount" style and notes without amounts', () => {
  assert.deepEqual(pick('Paneer - 200 gm'), { qty: 200, qtyMax: null, unit: 'g', name: 'Paneer', prep: '', note: '' });
  assert.deepEqual(pick('Basmati rice: 1 1/2 cups'), { qty: 1.5, qtyMax: null, unit: 'cup', name: 'Basmati rice', prep: '', note: '' });
  assert.deepEqual(pick('Tomatoes 4'), { qty: 4, qtyMax: null, unit: 'piece', name: 'Tomatoes', prep: '', note: '' });
  assert.deepEqual(pick('Salt - to taste'), { qty: null, qtyMax: null, unit: null, name: 'Salt', prep: '', note: 'to taste' });
  assert.deepEqual(pick('Oil for frying'), { qty: null, qtyMax: null, unit: null, name: 'Oil', prep: '', note: 'for frying' });
  assert.deepEqual(pick('a few curry leaves'), { qty: null, qtyMax: null, unit: null, name: 'curry leaves', prep: '', note: 'a few' });
});

test('cans with a size in brackets keep the size', () => {
  assert.deepEqual(parseIngredient('1 can (400 g) tomatoes').pack, { qty: 400, unit: 'g' });
  assert.deepEqual(parseIngredient('2 (400 ml) tins coconut milk').pack, { qty: 400, unit: 'ml' });
  assert.equal(parseIngredient('2 (400 ml) tins coconut milk').unit, 'can');
});

test('bad lines raise errors', () => {
  assert.throws(() => parseIngredient('0 cups sugar'), /zero quantity/);
  assert.throws(() => parseIngredient('2 cups'), /no ingredient name/);
  assert.equal(parseIngredient('1. Heat the oil'), null);
});

test('documents: titles, serves lines, sections and method are understood', () => {
  const [a, b, c] = parseRecipes(`# Dal (serves 4)
Ingredients:
1 cup toor dal
For the tadka:
1 tbsp ghee
Method:
Boil 2 cups water with the dal.
# Cookies
Makes 24 cookies
2 cups flour
2 cups
# Untitled count
3 eggs`);
  assert.equal(a.title, 'Dal');
  assert.equal(a.serves, 4);
  assert.deepEqual(a.sections, ['For the tadka']);
  assert.deepEqual(a.ingredients.map((i) => i.name), ['toor dal', 'ghee']);
  assert.equal(b.serves, 24);
  assert.equal(b.servesUnit, 'cookies');
  assert.deepEqual(b.errors, [{ line: 11, message: '"2 cups" has an amount but no ingredient name' }]);
  assert.equal(c.serves, 1);
  assert.equal(c.servesUnit, 'batch');
  assert.match(c.warnings[0], /No "Serves N" line/);
});

test('text without a # title becomes Recipe 1; numbered steps start the method', () => {
  const [r] = parseRecipes('Serves 2\n2 eggs\n1 tbsp butter\n1. Whisk 2 eggs\n2 cups nothing');
  assert.equal(r.title, 'Recipe 1');
  assert.equal(r.ingredients.length, 2);
});

test('zero servings is reported, not crashed on', () => {
  const [r] = parseRecipes('# Soup\nServes 0\n1 cup lentils');
  assert.equal(r.serves, 1);
  assert.match(r.errors[0].message, /at least/);
});
