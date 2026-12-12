import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessCategory, learnCategory, noteWords, categoryFromLabel, DEFAULT_CATEGORIES } from '../src/categories.js';

test('keyword guesses including plurals', () => {
  assert.equal(guessCategory('Swiggy order').category, 'food');
  assert.equal(guessCategory('medicines for mom').category, 'health');
  assert.equal(guessCategory('vegetables').category, 'groceries');
  assert.equal(guessCategory('xyz thing').category, 'other');
  assert.equal(guessCategory('xyz thing').reason, 'default');
});

test('learning a correction applies next time and is idempotent for built-ins', () => {
  let learned = learnCategory({}, 'Sharma uncle chai', 'family');
  assert.equal(guessCategory('chai', learned).category, 'family');
  assert.equal(guessCategory('sharma', learned).category, 'family');
  learned = learnCategory(learned, 'chai', 'food');
  assert.equal(learned.chai, undefined, 'built-in match removes the override');
  assert.equal(guessCategory('chai', learned).category, 'food');
});

test('learned ids that no longer exist are ignored', () => {
  assert.equal(guessCategory('chai', { chai: 'deleted-cat' }).category, 'food');
});

test('noteWords drops numbers, stopwords and punctuation', () => {
  assert.deepEqual(noteWords('Paid 2 coffees @ CCD, for Ravi!'), ['coffees', 'ccd', 'ravi']);
});

test('category labels from other apps map to ids', () => {
  assert.equal(categoryFromLabel('Food & Dining'), 'food');
  assert.equal(categoryFromLabel(' transport '), 'transport');
  assert.equal(categoryFromLabel('Bills'), 'bills');
  assert.equal(categoryFromLabel('Misc stuff'), null);
  assert.equal(categoryFromLabel(''), null);
  assert.ok(DEFAULT_CATEGORIES.every((c) => /^#[0-9a-f]{6}$/.test(c.color)));
});
