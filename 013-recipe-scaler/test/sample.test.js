import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SAMPLE_RECIPES, SAMPLE_PANTRY, SAMPLE_PACKS } from '../src/sample.js';
import { parseRecipes } from '../src/parse.js';

const file = (n) => readFileSync(new URL(`../samples/${n}`, import.meta.url), 'utf8');

test('embedded sample matches the sample files and parses cleanly', () => {
  assert.equal(SAMPLE_RECIPES, file('week.txt'));
  assert.equal(SAMPLE_PANTRY, file('pantry.txt'));
  assert.equal(SAMPLE_PACKS, file('packs.txt'));
  const rs = parseRecipes(SAMPLE_RECIPES);
  assert.deepEqual(rs.map((r) => r.title), ['Dal tadka', 'Jeera rice', 'Paneer butter masala', 'Banana pancakes']);
  assert.ok(rs.every((r) => !r.errors.length && !r.warnings.length));
});
