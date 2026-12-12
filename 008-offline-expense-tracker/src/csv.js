// CSV export/import and JSON backup. Export opens cleanly in Excel / Google
// Sheets; import accepts this app's own CSV as well as typical bank or other
// expense-app exports (separate Debit/Credit columns, day-first dates).

import { toDecimalString, parseAmount } from './money.js';
import { parseFlexibleDate, isISODate } from './dates.js';
import { categoryById, categoryFromLabel, guessCategory, categoriesOfKind, DEFAULT_CATEGORIES } from './categories.js';

export const CSV_HEADER = ['Date', 'Type', 'Amount', 'Category', 'Note', 'Method'];

function cell(value) {
  let s = String(value ?? '');
  // Spreadsheet formula injection: a note like "=HYPERLINK(...)" must stay text.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(entries, categories = DEFAULT_CATEGORIES) {
  const rows = [...entries]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt ?? 0) - (b.createdAt ?? 0)))
    .map((e) => [e.date, e.kind === 'income' ? 'Income' : 'Expense', toDecimalString(e.amount), categoryById(e.category, categories).name, e.note, e.method]);
  return [CSV_HEADER, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes, CRLF, BOM, ; or , delimiters. */
export function parseCSV(text) {
  let s = String(text ?? '').replace(/^﻿/, '');
  const firstLine = s.slice(0, s.search(/\r?\n|$/));
  const delim = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV has an unclosed quote.');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const ALIASES = {
  date: ['date', 'txndate', 'transactiondate', 'valuedate', 'day', 'when'],
  amount: ['amount', 'amt', 'value', 'price', 'cost', 'spent', 'amountinr', 'amountrs'],
  type: ['type', 'kind', 'drcr', 'debitcredit', 'transactiontype'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'withdrawalamt', 'withdrawalamount', 'dr', 'debitamount', 'paidout', 'expense'],
  credit: ['credit', 'deposit', 'deposits', 'depositamt', 'depositamount', 'cr', 'creditamount', 'paidin', 'income'],
  category: ['category', 'cat', 'head', 'tag'],
  note: ['note', 'notes', 'description', 'narration', 'details', 'particulars', 'remarks', 'item', 'what', 'memo', 'title'],
  method: ['method', 'mode', 'paymentmode', 'paymentmethod', 'account', 'paidby', 'via'],
};

function mapHeader(header) {
  const norm = header.map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const cols = {};
  for (const [key, names] of Object.entries(ALIASES)) {
    const idx = norm.findIndex((h, i) => names.includes(h) && !Object.values(cols).includes(i));
    if (idx >= 0) cols[key] = idx;
  }
  return cols;
}

function signedAmount(text) {
  const s = String(text ?? '').trim().replace(/\s/g, '');
  if (!s || s === '-' ) return null;
  const neg = /^-|^\(.*\)$|dr$/i.test(s);
  const v = parseAmount(s.replace(/^[-+(]|\)$|(dr|cr)$/gi, ''));
  return v === null ? null : neg ? -v : v;
}

/**
 * Import rows from CSV text.
 * @returns {{ entries: object[], errors: string[], skippedRows: number }}
 */
export function importCSV(text, { learned = {}, categories = DEFAULT_CATEGORIES } = {}) {
  const rows = parseCSV(text);
  if (rows.length < 2) return { entries: [], errors: ['The file has no data rows.'], skippedRows: 0 };
  const cols = mapHeader(rows[0]);
  const errors = [];
  if (cols.date === undefined) errors.push(`No date column found. Headers seen: ${rows[0].join(', ')}.`);
  if (cols.amount === undefined && cols.debit === undefined && cols.credit === undefined) errors.push('No Amount (or Debit/Credit) column found.');
  if (errors.length) return { entries: [], errors, skippedRows: rows.length - 1 };

  const entries = [];
  let skippedRows = 0;
  rows.slice(1).forEach((r, k) => {
    const line = k + 2;
    const get = (key) => (cols[key] === undefined ? '' : (r[cols[key]] ?? '').trim());
    const date = parseFlexibleDate(get('date'));
    if (!date) { errors.push(`Row ${line}: can't read date "${get('date')}".`); skippedRows++; return; }

    let amount = null;
    let kind = null;
    const debit = signedAmount(get('debit'));
    const credit = signedAmount(get('credit'));
    if (debit) { amount = Math.abs(debit); kind = 'expense'; }
    else if (credit) { amount = Math.abs(credit); kind = 'income'; }
    else if (cols.amount !== undefined) {
      const v = signedAmount(get('amount'));
      if (v) { amount = Math.abs(v); kind = v < 0 ? 'expense' : null; }
    }
    if (!amount) { errors.push(`Row ${line}: no usable amount.`); skippedRows++; return; }

    const typ = get('type').toLowerCase();
    if (/^(income|credit|cr|deposit|in|received)/.test(typ)) kind = 'income';
    else if (/^(expense|debit|dr|withdrawal|out|spent|paid)/.test(typ)) kind = 'expense';

    const note = get('note').replace(/^'(?=[=+\-@])/, '');
    let category = categoryFromLabel(get('category'), categories);
    if (category && kind && categoryById(category, categories).kind !== kind) category = null;
    if (!category) {
      // Bank exports tell us debit vs credit, so only guess among categories of that kind:
      // "AMAZON REFUND" as a credit is a refund, not shopping.
      const pool = kind ? categoriesOfKind(categories, kind) : categories;
      const g = guessCategory(note, learned, pool);
      category = g.reason === 'default' ? (kind === 'income' ? 'income' : 'other') : g.category;
    }
    kind = kind ?? categoryById(category, categories).kind;

    entries.push({ date, amount, kind, category, note, method: get('method').replace(/^'/, '') });
  });
  return { entries, errors, skippedRows };
}

export function entryKey(e) {
  return [e.date, e.kind, e.amount, String(e.note ?? '').trim().toLowerCase()].join('|');
}

/**
 * Add incoming entries that aren't already present. Re-importing the same file twice
 * adds nothing; two identical chais on the same day in one file are both kept.
 */
export function mergeEntries(existing, incoming) {
  const have = new Map();
  for (const e of existing) have.set(entryKey(e), (have.get(entryKey(e)) ?? 0) + 1);
  const seen = new Map();
  const added = [];
  let duplicates = 0;
  for (const e of incoming) {
    const k = entryKey(e);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n <= (have.get(k) ?? 0)) { duplicates++; continue; }
    added.push(e);
  }
  return { added, duplicates };
}

export const BACKUP_APP = 'offline-expense-tracker';

export function makeBackup({ entries, budgets, learned, settings }, now = new Date()) {
  return JSON.stringify({ app: BACKUP_APP, version: 1, exportedAt: now.toISOString(), entries, budgets, learned, settings }, null, 1);
}

/** Validate a backup file; throws with a readable message on anything off. */
export function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Not a valid backup: the file is not JSON.'); }
  if (!data || data.app !== BACKUP_APP || !Array.isArray(data.entries)) throw new Error('Not a backup from this app.');
  const entries = data.entries.map((e, i) => {
    const ok = e && isISODate(e.date) && Number.isSafeInteger(e.amount) && e.amount > 0 && (e.kind === 'expense' || e.kind === 'income');
    if (!ok) throw new Error(`Backup entry ${i + 1} is malformed.`);
    return { date: e.date, amount: e.amount, kind: e.kind, category: String(e.category ?? 'other'), note: String(e.note ?? ''), method: String(e.method ?? ''), id: e.id, createdAt: e.createdAt };
  });
  const budgets = {};
  for (const [k, v] of Object.entries(data.budgets ?? {})) if (Number.isSafeInteger(v) && v > 0) budgets[k] = v;
  const learned = {};
  for (const [k, v] of Object.entries(data.learned ?? {})) if (typeof v === 'string') learned[k] = v;
  return { entries, budgets, learned, settings: data.settings && typeof data.settings === 'object' ? data.settings : {} };
}
