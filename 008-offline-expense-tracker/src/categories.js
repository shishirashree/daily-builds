// Default categories and the keyword guesser used by quick entry and CSV import.
// The guesser learns from corrections: if you file "chai" under Food once,
// every later "chai" goes there too, ahead of the built-in keywords.

export const DEFAULT_CATEGORIES = [
  { id: 'food', name: 'Food & dining', kind: 'expense', color: '#e8590c',
    keywords: ['chai', 'tea', 'coffee', 'lunch', 'dinner', 'breakfast', 'snack', 'samosa', 'pizza', 'burger', 'biryani', 'dosa', 'canteen', 'mess', 'restaurant', 'cafe', 'swiggy', 'zomato', 'juice', 'icecream', 'thali', 'momos', 'food', 'starbucks', 'dominos'] },
  { id: 'groceries', name: 'Groceries', kind: 'expense', color: '#2f9e44',
    keywords: ['grocery', 'groceries', 'milk', 'vegetable', 'veggies', 'sabzi', 'sabji', 'fruit', 'egg', 'bread', 'atta', 'rice', 'dal', 'oil', 'ration', 'kirana', 'bigbasket', 'blinkit', 'zepto', 'instamart', 'dmart', 'supermarket'] },
  { id: 'transport', name: 'Transport', kind: 'expense', color: '#1971c2',
    keywords: ['uber', 'ola', 'rapido', 'auto', 'rickshaw', 'metro', 'bus', 'cab', 'taxi', 'train', 'irctc', 'flight', 'petrol', 'diesel', 'fuel', 'cng', 'parking', 'toll', 'fastag', 'bike'] },
  { id: 'rent', name: 'Rent & housing', kind: 'expense', color: '#5f3dc4', fixed: true,
    keywords: ['rent', 'pg', 'hostel', 'maintenance', 'deposit', 'brokerage', 'plumber', 'electrician', 'maid', 'cook'] },
  { id: 'bills', name: 'Bills & recharges', kind: 'expense', color: '#0c8599', fixed: true,
    keywords: ['electricity', 'bescom', 'tneb', 'msedcl', 'wifi', 'internet', 'broadband', 'recharge', 'jio', 'airtel', 'vi', 'bsnl', 'postpaid', 'prepaid', 'dth', 'tatasky', 'gas', 'cylinder', 'lpg', 'water', 'bill'] },
  { id: 'shopping', name: 'Shopping', kind: 'expense', color: '#c2255c',
    keywords: ['amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'clothes', 'shirt', 'jeans', 'kurta', 'saree', 'shoes', 'bag', 'watch', 'phone', 'charger', 'headphones', 'earphones', 'gadget', 'shopping'] },
  { id: 'health', name: 'Health', kind: 'expense', color: '#e03131',
    keywords: ['medicine', 'medicines', 'tablet', 'pharmacy', 'chemist', 'apollo', 'doctor', 'clinic', 'hospital', 'dentist', 'lab', 'test', 'checkup', 'gym', 'yoga', 'insurance'] },
  { id: 'education', name: 'Education', kind: 'expense', color: '#3b5bdb',
    keywords: ['book', 'books', 'notebook', 'stationery', 'pen', 'xerox', 'photocopy', 'printout', 'print', 'course', 'udemy', 'coursera', 'fees', 'fee', 'tuition', 'coaching', 'exam', 'library'] },
  { id: 'fun', name: 'Entertainment', kind: 'expense', color: '#f08c00',
    keywords: ['movie', 'cinema', 'pvr', 'inox', 'bookmyshow', 'netflix', 'prime', 'hotstar', 'spotify', 'youtube', 'concert', 'game', 'games', 'steam', 'outing', 'party', 'trip'] },
  { id: 'personal', name: 'Personal care', kind: 'expense', color: '#9c36b5',
    keywords: ['haircut', 'salon', 'parlour', 'parlor', 'barber', 'shampoo', 'soap', 'toothpaste', 'laundry', 'ironing', 'dhobi', 'cosmetics'] },
  { id: 'family', name: 'Gifts & family', kind: 'expense', color: '#d6336c',
    keywords: ['gift', 'gifts', 'birthday', 'wedding', 'donation', 'temple', 'church', 'mosque', 'gurudwara', 'charity', 'shagun', 'parents', 'mom', 'dad'] },
  { id: 'other', name: 'Other', kind: 'expense', color: '#868e96', keywords: [] },
  { id: 'salary', name: 'Salary', kind: 'income', color: '#2b8a3e',
    keywords: ['salary', 'stipend', 'payroll', 'wages'] },
  { id: 'refund', name: 'Refunds & cashback', kind: 'income', color: '#37b24d',
    keywords: ['refund', 'cashback', 'reversal', 'reimbursement', 'reimbursed'] },
  { id: 'income', name: 'Other income', kind: 'income', color: '#40c057',
    keywords: ['freelance', 'client', 'interest', 'dividend', 'received', 'pocket', 'allowance', 'sold', 'income', 'bonus', 'prize'] },
];

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'to', 'at', 'in', 'on', 'of', 'a', 'an', 'my', 'some', 'paid', 'bought', 'buy', 'got']);

export function noteWords(note) {
  return String(note ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('es') && /(ch|sh|x|s)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

const indexes = new WeakMap();
function index(categories) {
  if (indexes.has(categories)) return indexes.get(categories);
  const map = new Map();
  for (const c of categories) for (const k of c.keywords ?? []) if (!map.has(k)) map.set(k, c.id);
  indexes.set(categories, map);
  return map;
}

const byKind = new WeakMap();
/** The subset of categories of one kind ('expense' | 'income'), cached so keyword indexes are reused. */
export function categoriesOfKind(categories, kind) {
  if (!byKind.has(categories)) byKind.set(categories, {});
  const cache = byKind.get(categories);
  return (cache[kind] ??= categories.filter((c) => c.kind === kind));
}

/**
 * Guess a category for a free-text note.
 * @param {string} note
 * @param {Record<string,string>} learned word -> categoryId from the user's past choices
 * @returns {{ category: string, reason: string, word?: string }}
 */
export function guessCategory(note, learned = {}, categories = DEFAULT_CATEGORIES) {
  const words = noteWords(note);
  const ids = new Set(categories.map((c) => c.id));
  for (const w of words) {
    const hit = learned[w] ?? learned[singular(w)];
    if (hit && ids.has(hit)) return { category: hit, reason: 'learned', word: w };
  }
  const kw = index(categories);
  for (const w of words) {
    const hit = kw.get(w) ?? kw.get(singular(w));
    if (hit) return { category: hit, reason: 'keyword', word: w };
  }
  return { category: 'other', reason: 'default' };
}

/**
 * Remember the user's choice so the next entry with the same words is filed the same way.
 * Only words that are not already built-in keywords for that same category are stored,
 * keeping the map small. Returns a new object.
 */
export function learnCategory(learned, note, categoryId, categories = DEFAULT_CATEGORIES) {
  const kw = index(categories);
  const next = { ...learned };
  for (const w of noteWords(note)) {
    if (w.length < 3) continue;
    const s = singular(w);
    if (kw.get(w) === categoryId || kw.get(s) === categoryId) {
      delete next[w];
      continue;
    }
    next[w] = categoryId;
  }
  return next;
}

export function categoryById(id, categories = DEFAULT_CATEGORIES) {
  return categories.find((c) => c.id === id) ?? categories.find((c) => c.id === 'other');
}

/** Match an imported category label ("food", "Food & Dining", "transport ") to an id. */
export function categoryFromLabel(label, categories = DEFAULT_CATEGORIES) {
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const l = norm(label);
  if (!l) return null;
  const exact = categories.find((c) => norm(c.id) === l || norm(c.name) === l);
  if (exact) return exact.id;
  const partial = categories.find((c) => norm(c.name).startsWith(l) || l.startsWith(norm(c.name).slice(0, 5)));
  return partial ? partial.id : null;
}
