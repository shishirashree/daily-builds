import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRecipes } from '../src/parse.js';
import { scaleRecipe, scaleFactor, nounFor, servesLabel } from '../src/scale.js';

const recipe = (text) => parseRecipes(text)[0];
const texts = (s) => s.lines.map((l) => l.text);

test('scale factor validates input', () => {
  assert.equal(scaleFactor(4, 10), 2.5);
  assert.throws(() => scaleFactor(4, 0), /positive/);
  assert.throws(() => scaleFactor(4, NaN), /positive/);
});

test('scaling writes measurable amounts the way cooks measure', () => {
  const r = recipe('# Dal\nServes 4\n1 cup toor dal, washed\n1/2 tsp turmeric\n2 tbsp ghee\n250 g paneer\nSalt to taste\na few curry leaves');
  assert.deepEqual(texts(scaleRecipe(r, 10)), [
    '2½ cups toor dal, washed', '1¼ tsp turmeric', '¼ cup + 1 tbsp ghee', '630 g paneer', 'Salt to taste', 'a few curry leaves',
  ]);
  assert.deepEqual(texts(scaleRecipe(r, 2)), ['½ cup toor dal, washed', '¼ tsp turmeric', '1 tbsp ghee', '125 g paneer', 'Salt to taste', 'a few curry leaves']);
});

test('eggs and onions stay whole and the exact amount is shown', () => {
  const s = scaleRecipe(recipe('Serves 4\n2 eggs\n1 onion, chopped\n3 cloves garlic'), 5);
  assert.deepEqual(texts(s), ['3 eggs', '1 onion, chopped', '4 cloves garlic']);
  assert.equal(s.lines[0].hint, 'exactly 2.5');
  assert.equal(scaleRecipe(recipe('Serves 4\n1 egg'), 1).lines[0].text, '1 egg'); // never 0 eggs
});

test('ranges scale both ends', () => {
  const s = scaleRecipe(recipe('Serves 2\n2-3 green chillies\n1-2 tbsp oil'), 4);
  assert.deepEqual(texts(s), ['4–6 green chillies', '2 tbsp – ¼ cup oil']);
});

test('unit systems', () => {
  const r = recipe('Serves 2\n1 cup milk\n100 g butter');
  assert.deepEqual(texts(scaleRecipe(r, 4, { system: 'metric' })), ['480 ml milk', '200 g butter']);
  assert.deepEqual(texts(scaleRecipe(r, 4, { system: 'us' })), ['2 cups milk', '7 oz butter']);
});

test('gentle mode eases only seasonings and says so', () => {
  const r = recipe('Serves 2\n1 tsp salt\n2 tsp red chilli powder\n1 cup rice');
  const s = scaleRecipe(r, 6, { gentle: true });
  assert.deepEqual(texts(s), ['2⅔ tsp salt', '1 tbsp + 2⅓ tsp red chilli powder'.replace(' + 2⅓ tsp', ' + 2¼ tsp'), '3 cups rice']);
  assert.match(s.lines[0].hint, /add more to taste/);
  assert.equal(s.lines[2].hint, '');
  assert.ok(s.notes.some((n) => /2\.60x instead of 3\.00x/.test(n)));
});

test('baking and big-batch notes', () => {
  const cake = scaleRecipe(recipe('Serves 8\n2 cups flour\n1 tsp baking powder'), 16);
  assert.ok(cake.notes.some((n) => /several tins/.test(n)));
  const big = scaleRecipe(recipe('Serves 2\n1 onion'), 8);
  assert.ok(big.notes.some((n) => /Cooking time does not scale/.test(n)));
});

test('nouns follow the count, labels read naturally', () => {
  assert.equal(nounFor('onion', 3), 'onions');
  assert.equal(nounFor('Tomatoes', 1), 'Tomato');
  assert.equal(nounFor('green chillies', 1), 'green chilli');
  assert.equal(nounFor('green chilli', 4), 'green chillies');
  assert.equal(nounFor('ripe banana', 2), 'ripe bananas');
  assert.equal(servesLabel(10, ''), '10 servings');
  assert.equal(servesLabel(1, 'batch'), '1 batch');
  assert.equal(servesLabel(12, 'cookies'), '12 cookies');
});
