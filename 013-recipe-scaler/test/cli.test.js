import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('..', import.meta.url));
const run = (...a) => spawnSync(process.execPath, ['cli.js', ...a], { cwd: dir, encoding: 'utf8' });

test('CLI scales the sample and prints a merged list', () => {
  const r = run('samples/week.txt', '--people', '10', '--pantry', 'samples/pantry.txt', '--packs', 'samples/packs.txt');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dal tadka: 4 servings → 10 servings \(×2\.5\)/);
  assert.match(r.stdout, /Banana pancakes: 8 pancakes → 8 pancakes/);
  assert.match(r.stdout, /Paneer: 630 g → buy 4 × 200 g/);
  assert.match(r.stdout, /Already have: .*Salt/);
});

test('CLI --make targets one recipe; bad options exit 2', () => {
  const r = run('samples/week.txt', '--make', 'banana=16', '--list-only');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Bananas: 4/);
  assert.equal(run('samples/week.txt', '--make', 'soup=2').status, 2);
  assert.equal(run('samples/week.txt', '--people', '-1').status, 2);
  assert.equal(run('nope.txt').status, 2);
});
