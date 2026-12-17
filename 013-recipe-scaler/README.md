# Recipe Scaler & Shopping List

**Live demo:** https://shishirashree.github.io/daily-builds/013-recipe-scaler/

Paste your recipes as plain text, say how many people you're cooking for, and get every amount rewritten in measures you can use (`2½ cups`, `¼ cup + 1 tbsp`, `630 g`, `3 eggs`). You also get one shopping list for the whole menu: grouped by shop aisle, minus what's already in your kitchen, and rounded up to the pack sizes your shop sells.

## The problem

Cooking for a different number of people than the recipe serves is routine: a family dinner for 10, a hostel mess, a tiffin service, a party, meal-prepping for the week. The maths is where it goes wrong:

- **Scaled amounts come out as numbers nobody can measure.** 4 servings to 10 turns `¾ cup` into `1.875 cups` and `1 egg` into `2.5 eggs`. People round by eye, and the dish comes out off.
- **Recipes mix units.** One recipe says `1 cup toor dal`, another `250 g toor dal`, a third `Paneer - 200 gm`. You can't add those up in your head at the shop.
- **The same item goes by several names.** Curd and yogurt, jeera and cumin seeds, maida and all-purpose flour, hari mirch and green chillies. A list built by hand has duplicates.
- **You buy what you already have, or not enough.** A hand-written list doesn't subtract the pantry or know that milk comes in 500 ml pouches and butter in 100 g blocks.

## How this solves it

1. **Reads recipes the way people write them.** It handles `1½ tsp`, `1 1/2 cups`, `1-1/2 cups` (US style), `2-3 green chillies`, `200g`, `a pinch of hing`, `half a cup milk`, `1 can (400 g) tomatoes`, `Salt to taste`, `a few curry leaves` and the Indian `Paneer - 200 gm` / `Basmati rice: 1½ cups` style. It also reads `Serves 4`, `Makes 12 cookies` and `# Title (serves 4)`. Anything after `Method:` (or a numbered step) is ignored, so you can paste a whole recipe page. Lines it can't read are shown in red with their line number, and the rest still works.
2. **Writes amounts in measures you can use.** Under 1 tbsp it uses teaspoons (down to ⅛), under ¼ cup tablespoons, otherwise cups. A cup amount that no fraction fits within 6% becomes `1¾ cups + 2 tbsp`, and `3⅓ tbsp` becomes `3 tbsp + 1 tsp`. Grams round to steps a kitchen scale shows (5 g, 10 g, 50 g), and above 1000 g switch to kg. Eggs, onions, tomatoes and chillies stay whole and show the exact figure (`3 onions [exactly 2.5]`). You can show everything as written, in metric or in US units.
3. **Seasoning and baking notes.** An optional "go easy on spices" mode scales salt, chilli and spices up 20% less than the rest and tells you to finish to taste. Big pots lose less to evaporation, so a straight ×3 of the salt is often too much. When you double a recipe with baking powder or soda, it tells you to bake in more tins, not one deeper tin. From ×3 up, it reminds you that cooking time doesn't scale with quantity.
4. **Merges the whole menu into one list:**
   - Synonyms land on one line: over 200 English and Hindi names map to the name on the shop shelf.
   - Dry goods measured in cups are converted to grams with typical cup weights (toor dal 0.8 g/ml, maida 0.52 g/ml…), so `1 cup` and `250 g` add up. Liquids stay in ml or l.
   - Counted produce joins weighed produce using typical piece weights (an onion is about 150 g). A count on its own gets a `≈ 1.15 kg if buying by weight` hint for the sabziwala.
   - Cans with a size (`2 cans (400 g)`) add up by weight. Water is left off.
5. **Subtracts your pantry.** A name alone (`salt`) means you have plenty, and the item moves to "Already have". With an amount (`basmati rice 500 g`, `ghee 2 tbsp`, `onions 1 kg`), the amount is subtracted, converting between units where it can.
6. **Rounds up to pack sizes.** With `milk 500 ml`, `paneer 200 g` or `eggs 6`, each line says how many packs to buy (`Paneer: 630 g → buy 4 × 200 g`).
7. **Sorted by aisle, ready to share.** The list is grouped in shop order: vegetables, dairy, meat, grains and dals, spices, oil and ghee, baking, other. You can tick items off as you shop (ticks are saved on the device), copy the list as WhatsApp-ready text, or print it.

## Run it

Web app (no build step, no dependencies):

```bash
cd 013-recipe-scaler
npm start            # http://localhost:8080
```

CLI and tests (Node 18+):

```bash
npm run demo         # node cli.js samples/week.txt --people 10 --pantry samples/pantry.txt --packs samples/packs.txt
npm test             # node --test test/*.test.js
node cli.js my-recipes.txt --make "biryani=25" --units metric --gentle
node cli.js my-recipes.txt --people 6 --list-only > list.txt
```

| Option | Meaning |
|---|---|
| `--people N` | scale every recipe that has a `Serves N` line to N people (`Makes 8 pancakes` recipes keep their own count) |
| `--make "Title=N"` | scale one recipe; the title can be a case-insensitive prefix; repeatable |
| `--units original\|metric\|us` | how to write amounts (default: as the recipe wrote them) |
| `--gentle` | scale seasonings up 20% less and finish to taste |
| `--pantry FILE` / `--packs FILE` | what you have / how your shop sells things |
| `--list-only` | print only the shopping list |

The CLI exits with 1 if any line couldn't be read (the rest is still printed), and 2 for bad options.

## Example (sample data, cooking for 10)

```
Dal tadka: 4 servings → 10 servings (×2.5)
  2½ cups toor dal, washed
  3 onions, finely chopped   [exactly 2.5]
  5–8 green chillies, slit
  1¼ tsp turmeric powder
  ¼ cup + 1 tbsp ghee
  Salt to taste
  ...

Shopping list: 4 recipes, 22 items

*Vegetables & fruit*
- Onions: 8
- Tomatoes: 15
...
*Dairy & eggs*
- Butter: 100 g → buy 1 × 100 g
- Paneer: 630 g → buy 4 × 200 g
*Rice, dals, flour & nuts*
- Basmati rice: 460 g          (5 cups needed, minus the 500 g you have)
- Toor dal: 480 g → buy 1 × 500 g
...
Already have: Turmeric powder, Cumin seeds (jeera), Red chilli powder, Salt, Garam masala, Sugar
(left off: Water)
```

`samples/week.txt`, `samples/pantry.txt` and `samples/packs.txt` are sample files.

## Design notes

- **One core for both front ends.** `src/` holds plain ES modules (`parse.js`, `units.js`, `scale.js`, `foods.js`, `shopping.js`), and the web page and the CLI import the same files. There's no build step and no dependencies.
- **Base units inside, kitchen units outside.** Every measurable amount is stored as grams or millilitres. Units are only chosen when the amount is displayed, so a recipe can go from cups to metric and back without rounding drift. Count units (cloves, pinches, bunches) only add up with the same unit, unless the ingredient has a known piece weight.
- **Shopping rounds up, recipes round to nearest.** In the recipe card, 2.5 eggs shows as 3 with the exact figure beside it. On the list, everything rounds up, because running short at the stove is worse than a spare egg.
- **Conservative merging.** If two amounts can't be converted honestly (a bunch of coriander plus 2 tbsp of it), both are shown, joined with `+`. The tool doesn't guess.

## Limitations

- Cup weights and piece weights are typical values from kitchen conversion tables. Lines that use them are marked `≈`, so weigh where precision matters (baking).
- 1 cup = 240 ml, 1 tbsp = 15 ml, 1 tsp = 5 ml. A metric 250 ml cup or an Australian 20 ml tablespoon differs by up to 4–33%. Change `UNITS` in `src/units.js` if your measures differ.
- The ingredient dictionary (synonyms, densities, aisles) covers common Indian and Western home cooking. Unknown ingredients still scale and merge by exact name, and go under "Other".
- Free-form prose ("the juice of half a lemon") and quantities written after a long description aren't parsed. Rewrite those lines as `½ lemon, juiced`.
- Gentle seasoning scaling is a rule of thumb (cut 20% of the increase), not chemistry. Always taste.

## Ideas to extend this

1. **Import from a recipe URL.** Many recipe sites embed `schema.org/Recipe` JSON-LD. Parsing `recipeIngredient` and `recipeYield` would let you paste a link instead of text.
2. **Cost the menu.** Add a price per pack next to each pack size and show cost per recipe and per head. That's useful for tiffin services and event caterers when they quote prices.
3. **Weekly meal planner.** Pick recipes per day, scale each to who's eating that day, and build one list for the week, with "use first" hints for perishables like coriander and paneer.
