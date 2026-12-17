// Ingredient knowledge: names that mean the same thing, which shop aisle they live in, how much
// a cup of them weighs, and roughly how much one piece weighs. All figures are "about" values
// from common kitchen conversion tables; they exist so "1 cup toor dal" and "250 g toor dal"
// can land on one shopping line, not to replace a scale.

// Words that describe preparation or size, not what you buy.
const DESCRIPTORS = new Set(`chopped finely roughly thinly coarsely diced sliced minced grated crushed freshly fresh
large small medium big whole halved quartered peeled deseeded seeded boiled soaked washed rinsed cooked uncooked raw ripe
softened melted cold warm hot lukewarm room temperature packed heaped heaping level leveled levelled organic optional
pitted cubed shredded julienned beaten sifted toasted roasted frozen thawed of a an the some about approx few`.split(/\s+/));

// Synonyms (after singularising) -> canonical key. Hindi/regional names map to the name on most
// Indian shop shelves.
const SYNONYMS = {
  cilantro: 'coriander leaf', 'coriander leaf': 'coriander leaf', dhania: 'coriander leaf', 'dhania leaf': 'coriander leaf', 'coriander': 'coriander leaf', 'hara dhania': 'coriander leaf',
  'coriander powder': 'coriander powder', 'dhania powder': 'coriander powder', 'ground coriander': 'coriander powder',
  curd: 'yogurt', dahi: 'yogurt', yoghurt: 'yogurt', 'plain yogurt': 'yogurt', 'greek yogurt': 'yogurt',
  jeera: 'cumin seed', 'cumin seed': 'cumin seed', cumin: 'cumin seed', 'jeera powder': 'cumin powder', 'ground cumin': 'cumin powder',
  haldi: 'turmeric', 'turmeric powder': 'turmeric', 'haldi powder': 'turmeric',
  atta: 'whole wheat flour', 'wheat flour': 'whole wheat flour', 'whole wheat flour': 'whole wheat flour', 'chapati flour': 'whole wheat flour',
  maida: 'all-purpose flour', 'plain flour': 'all-purpose flour', 'all purpose flour': 'all-purpose flour', 'all-purpose flour': 'all-purpose flour', flour: 'all-purpose flour', 'refined flour': 'all-purpose flour',
  besan: 'gram flour', 'gram flour': 'gram flour', 'chickpea flour': 'gram flour',
  rava: 'semolina', sooji: 'semolina', suji: 'semolina', 'bombay rava': 'semolina',
  capsicum: 'capsicum', 'bell pepper': 'capsicum', 'green bell pepper': 'capsicum', 'shimla mirch': 'capsicum',
  'green chilli': 'green chilli', 'green chili': 'green chilli', 'green chile': 'green chilli', 'hari mirch': 'green chilli',
  'red chilli powder': 'red chilli powder', 'chilli powder': 'red chilli powder', 'chili powder': 'red chilli powder', 'lal mirch': 'red chilli powder', 'kashmiri red chilli powder': 'kashmiri chilli powder', 'kashmiri chilli powder': 'kashmiri chilli powder',
  'dry red chilli': 'dry red chilli', 'dried red chilli': 'dry red chilli', 'whole red chilli': 'dry red chilli', 'red chilli': 'dry red chilli',
  aloo: 'potato', potato: 'potato', pyaz: 'onion', pyaaz: 'onion', onion: 'onion', 'red onion': 'onion', tamatar: 'tomato', tomato: 'tomato',
  brinjal: 'brinjal', eggplant: 'brinjal', aubergine: 'brinjal', baingan: 'brinjal',
  okra: 'okra', bhindi: 'okra', 'lady finger': 'okra', ladyfinger: 'okra',
  'spring onion': 'spring onion', scallion: 'spring onion', 'green onion': 'spring onion',
  'garlic clove': 'garlic', garlic: 'garlic', lehsun: 'garlic', ginger: 'ginger', adrak: 'ginger', 'ginger garlic paste': 'ginger-garlic paste', 'ginger-garlic paste': 'ginger-garlic paste',
  'curry leaf': 'curry leaf', 'kadi patta': 'curry leaf', 'kari patta': 'curry leaf',
  'mustard seed': 'mustard seed', rai: 'mustard seed', sarson: 'mustard seed',
  hing: 'asafoetida', asafoetida: 'asafoetida',
  'kasuri methi': 'kasuri methi', 'dried fenugreek leaf': 'kasuri methi',
  'toor dal': 'toor dal', 'arhar dal': 'toor dal', 'tuvar dal': 'toor dal', 'pigeon pea': 'toor dal', 'split pigeon pea': 'toor dal',
  'moong dal': 'moong dal', 'masoor dal': 'masoor dal', 'red lentil': 'masoor dal', 'urad dal': 'urad dal', 'chana dal': 'chana dal',
  'basmati rice': 'basmati rice', basmati: 'basmati rice', rice: 'rice', chawal: 'rice',
  'black pepper': 'black pepper', pepper: 'black pepper', 'black peppercorn': 'black pepper', peppercorn: 'black pepper', 'kali mirch': 'black pepper',
  'baking soda': 'baking soda', 'bicarbonate of soda': 'baking soda', 'cooking soda': 'baking soda', 'soda bicarbonate': 'baking soda',
  'baking powder': 'baking powder', sugar: 'sugar', 'white sugar': 'sugar', 'granulated sugar': 'sugar', cheeni: 'sugar', 'caster sugar': 'sugar',
  'brown sugar': 'brown sugar', jaggery: 'jaggery', gur: 'jaggery',
  butter: 'butter', 'unsalted butter': 'butter', 'salted butter': 'butter', makhan: 'butter',
  ghee: 'ghee', 'clarified butter': 'ghee', oil: 'oil', 'cooking oil': 'oil', 'vegetable oil': 'oil', 'refined oil': 'oil', 'sunflower oil': 'oil',
  'mustard oil': 'mustard oil', 'olive oil': 'olive oil', 'extra virgin olive oil': 'olive oil', 'coconut oil': 'coconut oil',
  milk: 'milk', doodh: 'milk', 'full cream milk': 'milk', 'whole milk': 'milk', 'toned milk': 'milk',
  cream: 'cream', 'fresh cream': 'cream', malai: 'cream', 'heavy cream': 'cream', 'double cream': 'cream',
  paneer: 'paneer', 'cottage cheese': 'paneer', egg: 'egg', anda: 'egg',
  'lemon juice': 'lemon', lemon: 'lemon', nimbu: 'lemon', lime: 'lime',
  salt: 'salt', namak: 'salt', 'sea salt': 'salt', 'table salt': 'salt', 'kosher salt': 'salt',
  water: 'water', 'hot water': 'water', 'cold water': 'water', 'warm water': 'water', ice: 'water',
  'tea leaf': 'tea', 'tea powder': 'tea', tea: 'tea', chai: 'tea', 'chai patti': 'tea',
  cardamom: 'green cardamom', elaichi: 'green cardamom', 'green cardamom': 'green cardamom', 'cardamom pod': 'green cardamom',
  clove: 'cloves (laung)', laung: 'cloves (laung)', cinnamon: 'cinnamon', dalchini: 'cinnamon', 'cinnamon stick': 'cinnamon', 'bay leaf': 'bay leaf', 'tej patta': 'bay leaf',
  oat: 'oats', 'rolled oat': 'oats', oats: 'oats', poha: 'poha', 'flattened rice': 'poha',
  'vanilla extract': 'vanilla extract', vanilla: 'vanilla extract', 'vanilla essence': 'vanilla extract',
  banana: 'banana', kela: 'banana', carrot: 'carrot', gajar: 'carrot', pea: 'green peas', 'green pea': 'green peas', matar: 'green peas',
  'coconut milk': 'coconut milk', 'grated coconut': 'grated coconut', 'desiccated coconut': 'grated coconut', 'tomato puree': 'tomato puree', 'tomato paste': 'tomato paste',
  cashew: 'cashews', 'cashew nut': 'cashews', kaju: 'cashews', almond: 'almonds', badam: 'almonds', peanut: 'peanuts', moongphali: 'peanuts',
};

const DISPLAY = { 'coriander leaf': 'Coriander leaves', 'curry leaf': 'Curry leaves', 'cumin seed': 'Cumin seeds (jeera)', 'mustard seed': 'Mustard seeds',
  'whole wheat flour': 'Whole wheat flour (atta)', 'all-purpose flour': 'All-purpose flour (maida)', 'gram flour': 'Gram flour (besan)',
  semolina: 'Semolina (rava/sooji)', turmeric: 'Turmeric powder', 'green chilli': 'Green chillies', egg: 'Eggs', 'dry red chilli': 'Dry red chillies', yogurt: 'Yogurt (curd)',
  'green cardamom': 'Green cardamom', 'kasuri methi': 'Kasuri methi', tea: 'Tea leaves', lemon: 'Lemons', lime: 'Limes', potato: 'Potatoes', onion: 'Onions', tomato: 'Tomatoes', banana: 'Bananas', carrot: 'Carrots' };

// Grams per millilitre (1 cup = 240 ml). Liquids stay in volume on the shopping list.
const DENSITY = {
  'all-purpose flour': 0.52, 'whole wheat flour': 0.5, 'gram flour': 0.38, semolina: 0.7, sugar: 0.83, 'brown sugar': 0.9, jaggery: 0.8,
  rice: 0.8, 'basmati rice': 0.8, 'toor dal': 0.8, 'moong dal': 0.85, 'masoor dal': 0.8, 'urad dal': 0.85, 'chana dal': 0.8, oats: 0.38, poha: 0.3,
  butter: 0.95, ghee: 0.91, oil: 0.92, 'mustard oil': 0.92, 'olive oil': 0.91, 'coconut oil': 0.92, milk: 1.03, cream: 1.0, yogurt: 1.03, water: 1,
  salt: 1.2, 'baking soda': 0.9, 'baking powder': 0.8, 'cocoa powder': 0.42, 'grated coconut': 0.35, cashews: 0.55, almonds: 0.6, peanuts: 0.6,
  'green peas': 0.6, 'tomato puree': 1.05, 'coconut milk': 1.0, honey: 1.42, paneer: 0.55, tea: 0.35, turmeric: 0.45, 'red chilli powder': 0.45,
  'coriander powder': 0.35, 'cumin seed': 0.4, 'cumin powder': 0.4, 'mustard seed': 0.6, 'garam masala': 0.4, 'black pepper': 0.5,
};
const LIQUID = new Set(['oil', 'mustard oil', 'olive oil', 'coconut oil', 'milk', 'cream', 'water', 'coconut milk', 'honey', 'vanilla extract', 'lemon juice']);

// About how much one counted unit weighs, in grams.
const PIECE_GRAMS = {
  onion: { piece: 150 }, tomato: { piece: 100 }, potato: { piece: 150 }, carrot: { piece: 80 }, capsicum: { piece: 150 },
  banana: { piece: 120 }, lemon: { piece: 60 }, lime: { piece: 40 }, brinjal: { piece: 250 }, egg: { piece: 50 },
  'green chilli': { piece: 4 }, garlic: { clove: 5, bulb: 40, pod: 5 }, ginger: { inch: 10, piece: 20 }, butter: { stick: 113, cube: 10 },
  paneer: { cube: 10 }, cinnamon: { stick: 3, inch: 1 },
};

// Never half an egg: these round to whole numbers.
const WHOLE = new Set(['egg', 'green chilli', 'onion', 'tomato', 'potato', 'lemon', 'lime', 'banana', 'bay leaf', 'can', 'dry red chilli', 'green cardamom', 'cloves (laung)']);

// Shop aisles, in the order a typical Indian kirana/supermarket walk goes.
export const AISLES = ['Vegetables & fruit', 'Dairy & eggs', 'Meat & fish', 'Rice, dals, flour & nuts', 'Spices & masalas', 'Oil & ghee', 'Baking & sweet', 'Other'];
const AISLE_OF = {
  'coriander leaf': 0, 'curry leaf': 0, 'green chilli': 0, ginger: 0, garlic: 0, onion: 0, tomato: 0, potato: 0, lemon: 0, lime: 0, 'spring onion': 0, mint: 0, 'green peas': 0, 'grated coconut': 0, 'ginger-garlic paste': 0,
  egg: 1, ghee: 5, butter: 1, paneer: 1, yogurt: 1, milk: 1, cream: 1,
  salt: 4, tea: 7, 'baking soda': 6, 'baking powder': 6, sugar: 6, 'brown sugar': 6, jaggery: 6, 'vanilla extract': 6, 'tomato puree': 7, 'tomato paste': 7, 'coconut milk': 7,
  'bay leaf': 4, 'dry red chilli': 4, asafoetida: 4, 'kasuri methi': 4,
};
const AISLE_RULES = [
  [4, /powder|masala|seed|cardamom|clove|cinnamon|pepper|saffron|nutmeg|mace|ajwain|fenugreek|methi|chilli flake|oregano|paprika|star anise|fennel|saunf|turmeric/],
  [3, /flour|atta|maida|besan|rice|dal|cashew|almond|peanut|raisin|walnut|pista|nut$|lentil|oat|poha|rava|semolina|sooji|pasta|noodle|vermicelli|chana|rajma|moong|urad|masoor|millet|ragi|quinoa|bread/],
  [2, /chicken|mutton|lamb|fish|prawn|shrimp|meat|beef|pork|keema|bacon/],
  [1, /milk|curd|yogurt|paneer|cheese|cream|butter/],
  [5, /oil|ghee/],
  [6, /sugar|cocoa|chocolate|yeast|vanilla|honey|essence|gelatin|custard/],
  [0, /leaf|leaves|onion|tomato|potato|carrot|bean|pea|spinach|palak|cabbage|cauliflower|gobi|brinjal|okra|cucumber|mushroom|capsicum|banana|apple|mango|lemon|lime|coconut|beetroot|radish|pumpkin|gourd|lauki|corn|herb|mint|basil|parsley|berry|fruit|orange|chilli|garlic|ginger|veg/],
];

const KEEP_S = /(ss|us|is|ous)$/;
export function singular(word) {
  if (word.length < 4 || KEEP_S.test(word)) return word;
  if (/ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/leaves$/.test(word)) return word.replace(/leaves$/, 'leaf');
  if (/(tomato|potato|mango)es$/.test(word)) return word.slice(0, -2);
  if (/(ch|sh|x)es$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}
// "chillies" must become "chilli", not "chilly": fix up the -ies rule for words ending in -lli.
const IES_FIX = { chilly: 'chilli', chily: 'chili' };

export function pluralWord(word) {
  if (/(s|x|ch|sh)$/.test(word)) return word + 'es';
  if (/(tomato|potato|mango)$/.test(word)) return word + 'es';
  if (/[^aeiou]y$/.test(word)) return word.slice(0, -1) + 'ies';
  if (/leaf$/.test(word)) return word.replace(/leaf$/, 'leaves');
  if (/chilli$/.test(word)) return word + 'es';
  return word + 's';
}

// "2 large onions, finely chopped" -> key "onion". Returns { key, display }.
export function canonical(name) {
  let s = name.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[.*•]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = s.split(' ').filter((w) => w && !DESCRIPTORS.has(w));
  if (!words.length) return { key: s, display: cap(s) };
  const sing = words.map((w) => { const x = singular(w); return IES_FIX[x] || x; });
  const joined = sing.join(' ');
  let key = SYNONYMS[joined] || SYNONYMS[words.join(' ')];
  if (!key) {
    // try dropping leading words one at a time: "kashmiri red chilli powder" -> "red chilli powder"
    for (let i = 1; i <= sing.length - 2 && !key; i++) key = SYNONYMS[sing.slice(i).join(' ')];
  }
  key = key || joined;
  return { key, display: DISPLAY[key] || cap(key) };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function aisleOf(key) {
  if (key in AISLE_OF) return AISLES[AISLE_OF[key]];
  for (const [i, re] of AISLE_RULES) if (re.test(key)) return AISLES[i];
  return AISLES[7];
}

export const densityOf = (key) => DENSITY[key];
export const isLiquid = (key) => LIQUID.has(key);
export const pieceGrams = (key, unit) => PIECE_GRAMS[key]?.[unit];
export const isWhole = (key) => WHOLE.has(key);
export const isWater = (key) => key === 'water';

// Spices, salt and heat: the things cooks say to scale up cautiously and finish to taste.
export const isSeasoning = (key) => aisleOf(key) === 'Spices & masalas' || key === 'green chilli' || key === 'dry red chilli';
export const isLeavening = (key) => /baking soda|baking powder|yeast/.test(key);
