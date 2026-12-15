"""Storage: the same small interface backed by SQLite (CLI) or plain dicts (browser, tests).

Records are plain dicts so both backends behave identically:
  book   {acc, title, author, price, status}          status: available | lost | withdrawn
  member {id, name, type, grp, phone, active}
  loan   {id, acc, member_id, issued, due, returned, renewals, fine, lost}
  entry  {id, member_id, on, kind, amount, loan_id, note}  kind: fine | lost | payment | waiver
Dates are ISO strings. Entry amounts are + for money owed, - for money paid or waived.
"""

from __future__ import annotations

import json

BOOK = ("acc", "title", "author", "price", "status")
MEMBER = ("id", "name", "type", "grp", "phone", "active")
LOAN = ("id", "acc", "member_id", "issued", "due", "returned", "renewals", "fine", "lost")
ENTRY = ("id", "member_id", "on", "kind", "amount", "loan_id", "note")


class MemoryStore:
    def __init__(self, data: dict | None = None):
        data = data or {}
        self.policy = data.get("policy")
        self._books = {b["acc"]: dict(b) for b in data.get("books", [])}
        self._members = {m["id"]: dict(m) for m in data.get("members", [])}
        self._loans = [dict(x) for x in data.get("loans", [])]
        self._entries = [dict(x) for x in data.get("entries", [])]

    def to_json(self) -> str:
        return json.dumps({"policy": self.policy, "books": self.books(), "members": self.members(),
                           "loans": self._loans, "entries": self._entries}, ensure_ascii=False)

    def get_policy(self):
        return self.policy

    def save_policy(self, d: dict) -> None:
        self.policy = d

    def add_book(self, b: dict) -> None:
        self._books[b["acc"]] = {k: b.get(k) for k in BOOK}

    def get_book(self, acc: str):
        b = self._books.get(acc)
        return dict(b) if b else None

    def update_book(self, acc: str, **f) -> None:
        self._books[acc].update(f)

    def books(self) -> list[dict]:
        return [dict(b) for b in sorted(self._books.values(), key=lambda b: b["acc"])]

    def add_member(self, m: dict) -> None:
        self._members[m["id"]] = {k: m.get(k) for k in MEMBER}

    def get_member(self, mid: str):
        m = self._members.get(mid)
        return dict(m) if m else None

    def update_member(self, mid: str, **f) -> None:
        self._members[mid].update(f)

    def members(self) -> list[dict]:
        return [dict(m) for m in sorted(self._members.values(), key=lambda m: m["id"])]

    def add_loan(self, loan: dict) -> int:
        loan = {k: loan.get(k) for k in LOAN}
        loan["id"] = len(self._loans) + 1
        self._loans.append(loan)
        return loan["id"]

    def update_loan(self, lid: int, **f) -> None:
        self._loans[lid - 1].update(f)

    def loans(self, open_only=False, member_id=None, acc=None) -> list[dict]:
        out = [dict(x) for x in self._loans
               if (not open_only or x["returned"] is None)
               and (member_id is None or x["member_id"] == member_id)
               and (acc is None or x["acc"] == acc)]
        return out

    def add_entry(self, e: dict) -> None:
        e = {k: e.get(k) for k in ENTRY}
        e["id"] = len(self._entries) + 1
        self._entries.append(e)

    def entries(self, member_id=None) -> list[dict]:
        return [dict(e) for e in self._entries if member_id is None or e["member_id"] == member_id]

    def commit(self) -> None:
        pass


SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books (
  acc TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, price REAL,
  status TEXT NOT NULL DEFAULT 'available');
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, grp TEXT, phone TEXT,
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  acc TEXT NOT NULL REFERENCES books(acc), member_id TEXT NOT NULL REFERENCES members(id),
  issued TEXT NOT NULL, due TEXT NOT NULL, returned TEXT, renewals INTEGER NOT NULL DEFAULT 0,
  fine REAL, lost INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS loans_open ON loans(returned);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_loan_per_copy ON loans(acc) WHERE returned IS NULL;
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT NOT NULL REFERENCES members(id),
  "on" TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, loan_id INTEGER, note TEXT);
"""


class SqliteStore:
    def __init__(self, path: str):
        import sqlite3  # imported here so the browser build (no sqlite3 in Pyodide core) still loads

        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(SCHEMA)

    def _rows(self, sql, args=()) -> list[dict]:
        rows = [dict(r) for r in self.db.execute(sql, args)]
        for r in rows:
            for k in ("active", "lost"):
                if k in r:
                    r[k] = bool(r[k])
        return rows

    def get_policy(self):
        row = self.db.execute("SELECT value FROM settings WHERE key='policy'").fetchone()
        return json.loads(row[0]) if row else None

    def save_policy(self, d: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO settings VALUES ('policy', ?)", (json.dumps(d),))

    def _insert(self, table, cols, rec):
        cols = [c for c in cols if c != "id" or table == "members"]
        q = ", ".join(f'"{c}"' for c in cols)
        cur = self.db.execute(f"INSERT INTO {table} ({q}) VALUES ({', '.join('?' * len(cols))})",
                              [rec.get(c) for c in cols])
        return cur.lastrowid

    def _update(self, table, key, kval, f):
        if f:
            sets = ", ".join(f'"{k}" = ?' for k in f)
            self.db.execute(f"UPDATE {table} SET {sets} WHERE {key} = ?", [*f.values(), kval])

    def add_book(self, b):
        self.db.execute("INSERT OR REPLACE INTO books VALUES (?,?,?,?,?)", [b.get(k) for k in BOOK])

    def get_book(self, acc):
        r = self._rows("SELECT * FROM books WHERE acc = ?", (acc,))
        return r[0] if r else None

    def update_book(self, acc, **f):
        self._update("books", "acc", acc, f)

    def books(self):
        return self._rows("SELECT * FROM books ORDER BY acc")

    def add_member(self, m):
        self.db.execute("INSERT OR REPLACE INTO members VALUES (?,?,?,?,?,?)",
                        [m.get(k) for k in MEMBER])

    def get_member(self, mid):
        r = self._rows("SELECT * FROM members WHERE id = ?", (mid,))
        return r[0] if r else None

    def update_member(self, mid, **f):
        self._update("members", "id", mid, f)

    def members(self):
        return self._rows("SELECT * FROM members ORDER BY id")

    def add_loan(self, loan):
        return self._insert("loans", LOAN, loan)

    def update_loan(self, lid, **f):
        self._update("loans", "id", lid, f)

    def loans(self, open_only=False, member_id=None, acc=None):
        where, args = [], []
        if open_only:
            where.append("returned IS NULL")
        if member_id is not None:
            where.append("member_id = ?"); args.append(member_id)
        if acc is not None:
            where.append("acc = ?"); args.append(acc)
        sql = "SELECT * FROM loans" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY id"
        return self._rows(sql, args)

    def add_entry(self, e):
        self._insert("entries", ENTRY, e)

    def entries(self, member_id=None):
        if member_id is None:
            return self._rows("SELECT * FROM entries ORDER BY id")
        return self._rows("SELECT * FROM entries WHERE member_id = ? ORDER BY id", (member_id,))

    def commit(self):
        self.db.commit()
