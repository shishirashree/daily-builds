import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fraction, spoonCup, presentMeasure, presentCount, parseUnit, niceMetric } from '../src/units.js';

const txt = (parts) => parts.map((p) => p.text).join(' + ');

test('fraction snaps to kitchen fractions', () => {
  assert.equal(fraction(2.27).text, '2¼');
  assert.equal(fraction(0.34).text, '⅓');
  assert.equal(fraction(0.97).text, '1');
  assert.equal(fraction(0.12, { eighths: true }).text, '⅛');
  assert.equal(fraction(1.66).text, '1⅔');
});

test('spoons and cups pick the measure a cook would use', () => {
  assert.equal(txt(spoonCup(2.5)), '½ tsp');
  assert.equal(txt(spoonCup(15)), '1 tbsp');
  assert.equal(txt(spoonCup(37.5)), '2½ tbsp');
  assert.equal(txt(spoonCup(50)), '3 tbsp + 1 tsp');
  assert.equal(txt(spoonCup(240 * 2.5)), '2½ cups');
  assert.equal(txt(spoonCup(240 * 1.875)), '1¾ cups + 2 tbsp');
  assert.equal(txt(spoonCup(0.3)), 'a pinch');
});

test('metric amounts round to steps a scale shows, kg above 1000 g', () => {
  assert.equal(txt(presentMeasure(633, 'mass', 'g', 'original')), '630 g');
  assert.equal(txt(presentMeasure(633, 'mass', 'g', 'original', { up: true })), '640 g');
  assert.equal(txt(presentMeasure(1520, 'mass', 'g', 'metric')), '1.5 kg');
  assert.equal(txt(presentMeasure(1250, 'volume', 'ml', 'original')), '1.25 l');
  assert.equal(niceMetric(7.2), 7);
});

test('unit systems convert between metric and US', () => {
  assert.equal(txt(presentMeasure(480, 'volume', 'cup', 'metric')), '480 ml');
  assert.equal(txt(presentMeasure(10, 'volume', 'tsp', 'metric')), '2 tsp'); // spoons stay spoons
  assert.equal(txt(presentMeasure(250, 'mass', 'g', 'us')), '8¾ oz');
  assert.equal(txt(presentMeasure(907, 'mass', 'g', 'us')), '2 lb');
  assert.equal(txt(presentMeasure(500, 'volume', 'ml', 'us')), '2 cups');
});

test('counts: halves, whole-only items never round to zero', () => {
  assert.equal(presentCount(2.4, 'piece').text, '2½');
  assert.equal(presentCount(0.3, 'piece', { whole: true }).text, '1');
  assert.equal(presentCount(2.2, 'piece', { whole: true, up: true }).text, '3');
  assert.equal(presentCount(3, 'clove').text, '3 cloves');
  assert.equal(presentCount(1, 'pinch').text, '1 pinch');
});

test('parseUnit does not eat the start of a word', () => {
  assert.equal(parseUnit('garlic'), null);
  assert.equal(parseUnit('tomatoes'), null);
  assert.deepEqual(parseUnit('gms paneer'), { unit: 'g', rest: 'paneer', scale: 1 });
  assert.equal(parseUnit('T sugar').unit, 'tbsp');
  assert.equal(parseUnit('t sugar').unit, 'tsp');
  assert.equal(parseUnit('fl oz milk').unit, 'floz');
  assert.equal(parseUnit('cm ginger').scale, 0.4);
});
