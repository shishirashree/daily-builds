// On-device storage: IndexedDB (survives restarts, works offline, no account).
// Falls back to localStorage when IndexedDB is unavailable (e.g. some private modes).

const DB_NAME = 'offline-expense-tracker';
const LS_KEY = 'offline-expense-tracker:v1';

function req(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

async function openIDB() {
  if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    db.createObjectStore('entries', { keyPath: 'id' });
    db.createObjectStore('kv');
  };
  return req(open);
}

class IDBStore {
  constructor(db) { this.db = db; this.kind = 'IndexedDB'; }
  tx(store, mode = 'readonly') { return this.db.transaction(store, mode).objectStore(store); }
  async allEntries() { return req(this.tx('entries').getAll()); }
  async putEntries(list) {
    const t = this.db.transaction('entries', 'readwrite');
    for (const e of list) t.objectStore('entries').put(e);
    return new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  async deleteEntry(id) { return req(this.tx('entries', 'readwrite').delete(id)); }
  async clearEntries() { return req(this.tx('entries', 'readwrite').clear()); }
  async get(key) { return req(this.tx('kv').get(key)); }
  async set(key, value) { return req(this.tx('kv', 'readwrite').put(value, key)); }
}

class LocalStore {
  constructor() {
    this.kind = 'localStorage';
    try { this.data = JSON.parse(localStorage.getItem(LS_KEY)) ?? { entries: {}, kv: {} }; } catch { this.data = { entries: {}, kv: {} }; }
  }
  save() { localStorage.setItem(LS_KEY, JSON.stringify(this.data)); }
  async allEntries() { return Object.values(this.data.entries); }
  async putEntries(list) { for (const e of list) this.data.entries[e.id] = e; this.save(); }
  async deleteEntry(id) { delete this.data.entries[id]; this.save(); }
  async clearEntries() { this.data.entries = {}; this.save(); }
  async get(key) { return this.data.kv[key]; }
  async set(key, value) { this.data.kv[key] = value; this.save(); }
}

class MemoryStore extends LocalStore {
  constructor() { super(); this.kind = 'memory (not saved)'; this.data = { entries: {}, kv: {} }; }
  save() {}
}

export async function openStore() {
  try { return new IDBStore(await openIDB()); } catch { /* fall through */ }
  try { localStorage.setItem(LS_KEY + ':probe', '1'); localStorage.removeItem(LS_KEY + ':probe'); return new LocalStore(); } catch { /* fall through */ }
  return new MemoryStore();
}

export function newId() {
  return (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
}
