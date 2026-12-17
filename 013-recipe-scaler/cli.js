#!/usr/bin/env node
// Scale recipes and print one merged shopping list.
//   node cli.js samples/week.txt --people 10 --pantry samples/pantry.txt --packs samples/packs.txt
import { readFileSync } from 'node:fs';
import { parseRecipes } from './src/parse.js';
import { scaleRecipe, servesLabel } from './src/scale.js';
import { buildShoppingList, shoppingText } from './src/shopping.js';

const USAGE = `Usage: node cli.js RECIPES.txt [options]

  --people N            scale every "Serves N" recipe to N people
  --make "Title=N"      scale one recipe (repeatable; title match is case-insensitive prefix)
  --units original|metric|us   how to write amounts (default: original)
  --gentle              scale salt, chilli and spices up 20% less and finish to taste
  --pantry FILE         what you already have ("salt", "rice 2 kg"): subtracted from the list
  --packs FILE          pack sizes ("milk 500 ml", "eggs 6"): rounds the list up to whole packs
  --list-only           print only the shopping list
`;

function args(argv) {
  const o = { files: [], make: [], units: 'original', gentle: false, listOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { if (i + 1 >= argv.length) fail(`${a} needs a value`); return argv[++i]; };
    if (a === '--people') o.people = Number(val());
    else if (a === '--make') o.make.push(val());
    else if (a === '--units') o.units = val();
    else if (a === '--gentle') o.gentle = true;
    else if (a === '--pantry') o.pantry = val();
    else if (a === '--packs') o.packs = val();
    else if (a === '--list-only') o.listOnly = true;
    else if (a === '-h' || a === '--help') { process.stdout.write(USAGE); process.exit(0); }
    else if (a.startsWith('-')) fail(`unknown option ${a}`);
    else o.files.push(a);
  }
  if (!o.files.length) fail('give a recipes file');
  if (!['original', 'metric', 'us'].includes(o.units)) fail('--units must be original, metric or us');
  if (o.people != null && !(o.people > 0)) fail('--people must be a positive number');
  return o;
}

function fail(msg) {
  process.stderr.write(`error: ${msg}\n\n${USAGE}`);
  process.exit(2);
}

const read = (f) => { try { return readFileSync(f, 'utf8'); } catch (e) { fail(`cannot read ${f}: ${e.code || e.message}`); } };

const o = args(process.argv.slice(2));
const recipes = o.files.flatMap((f) => parseRecipes(read(f)));
const targets = new Map();
for (const m of o.make) {
  const [title, n] = m.split(/=(?=[^=]*$)/);
  const r = recipes.find((x) => x.title.toLowerCase().startsWith(title.trim().toLowerCase()));
  if (!r) fail(`no recipe titled "${title}" (have: ${recipes.map((x) => x.title).join(', ')})`);
  if (!(Number(n) > 0)) fail(`--make "${m}" needs a positive number after =`);
  targets.set(r, Number(n));
}

let problems = 0;
const scaled = [];
for (const r of recipes) {
  for (const e of r.errors) { problems++; process.stderr.write(`${r.title}, line ${e.line}: ${e.message}\n`); }
  const target = targets.get(r) ?? r.make ?? (o.people && !r.servesUnit ? o.people : r.serves);
  const s = scaleRecipe(r, target, { system: o.units, gentle: o.gentle });
  scaled.push(s);
  if (o.listOnly) continue;
  const x = s.factor === 1 ? '' : ` (×${Math.round(s.factor * 100) / 100})`;
  console.log(`\n${s.title}: ${servesLabel(s.serves, s.servesUnit)} → ${servesLabel(s.target, s.servesUnit)}${x}`);
  for (const l of s.lines) console.log(`  ${l.text}${l.hint ? `   [${l.hint}]` : ''}`);
  for (const w of r.warnings) console.log(`  ! ${w}`);
  for (const n of s.notes) console.log(`  * ${n}`);
}

const list = buildShoppingList(scaled, {
  system: o.units === 'us' ? 'us' : 'metric',
  pantry: o.pantry ? read(o.pantry) : '',
  packs: o.packs ? read(o.packs) : '',
});
for (const e of list.errors) { problems++; process.stderr.write(`${e.where}, line ${e.line}: ${e.message}\n`); }
console.log(`\n${shoppingText(list, `Shopping list: ${scaled.length} recipe${scaled.length === 1 ? '' : 's'}, ${list.count} items`)}`);
if (list.skipped.length) console.log(`(left off: ${list.skipped.join(', ')})`);
process.exit(problems ? 1 : 0);
