"""Library desk operations (issue, return, renew, lost, pay) and the reports built on them.

Every operation takes the date it happens on, so registers can be back-filled and tests are exact.
"""

from __future__ import annotations

import csv
import io
import re
from collections import Counter, defaultdict
from datetime import date

from .policy import Policy, PolicyError


class LibraryError(ValueError):
    pass


def _d(s) -> date:
    if isinstance(s, date):
        return s
    try:
        return date.fromisoformat(str(s).strip())
    except ValueError:
        raise LibraryError(f"{s!r} is not a date (use YYYY-MM-DD)") from None


def _natural(s: str) -> list:
    """Sort key so class "8-A" comes before "10-A"."""
    return [(0, int(t), "") if t.isdigit() else (1, 0, t.lower()) for t in re.split(r"(\d+)", s) if t]


def _money(x: float) -> float:
    return round(x + 0.0, 2)


class Library:
    def __init__(self, store):
        self.store = store
        raw = store.get_policy()
        self.policy = Policy.from_dict(raw) if raw else Policy()
        if not raw:
            store.save_policy(self.policy.to_dict())

    def save_policy(self) -> None:
        self.policy.validate()
        self.store.save_policy(self.policy.to_dict())

    # ---- catalogue and members -----------------------------------------
    def add_book(self, acc, title, author="", price=0.0, replace=False) -> dict:
        acc, title = str(acc).strip(), str(title).strip()
        if not acc or not title:
            raise LibraryError("a book needs an accession number and a title")
        if not replace and self.store.get_book(acc):
            raise LibraryError(f"accession number {acc} already exists")
        try:
            price = float(price or 0)
        except ValueError:
            raise LibraryError(f"price {price!r} for {acc} is not a number") from None
        book = {"acc": acc, "title": title, "author": str(author or "").strip(), "price": price,
                "status": "available"}
        old = self.store.get_book(acc)
        if old:
            book["status"] = old["status"]
        self.store.add_book(book)
        return book

    def add_member(self, mid, name, mtype, grp="", phone="", replace=False) -> dict:
        mid, name, mtype = str(mid).strip(), str(name).strip(), str(mtype).strip().lower()
        if not mid or not name:
            raise LibraryError("a member needs an ID and a name")
        if not replace and self.store.get_member(mid):
            raise LibraryError(f"member ID {mid} already exists")
        try:
            self.policy.rule(mtype)
        except PolicyError as e:
            raise LibraryError(str(e)) from None
        m = {"id": mid, "name": name, "type": mtype, "grp": str(grp or "").strip(),
             "phone": str(phone or "").strip(), "active": True}
        self.store.add_member(m)
        return m

    def book(self, acc) -> dict:
        b = self.store.get_book(str(acc).strip())
        if not b:
            raise LibraryError(f"no book with accession number {acc}")
        return b

    def member(self, mid) -> dict:
        m = self.store.get_member(str(mid).strip())
        if not m:
            raise LibraryError(f"no member with ID {mid}")
        return m

    def _open_loan(self, acc) -> dict:
        loans = self.store.loans(open_only=True, acc=str(acc).strip())
        if not loans:
            self.book(acc)
            raise LibraryError(f"book {acc} is not on loan")
        return loans[0]

    # ---- desk ------------------------------------------------------------
    def issue(self, mid, acc, on, enforce_limits=True) -> dict:
        """Lend a copy. enforce_limits=False (register import) still refuses double-issues,
        but skips the book limit / overdue / unpaid-fine checks, since history already happened."""
        on = _d(on)
        m, b = self.member(mid), self.book(acc)
        if not m["active"]:
            raise LibraryError(f"{m['name']} ({m['id']}) is no longer an active member")
        if b["status"] != "available":
            raise LibraryError(f"book {b['acc']} is marked {b['status']}")
        holder = self.store.loans(open_only=True, acc=b["acc"])
        if holder:
            raise LibraryError(f"book {b['acc']} is already issued to {holder[0]['member_id']} "
                               f"(due {holder[0]['due']})")
        if enforce_limits:
            self._check_limits(m, on)
        due = self.policy.due_date(on, m["type"])
        loan = {"acc": b["acc"], "member_id": m["id"], "issued": on.isoformat(),
                "due": due.isoformat(), "returned": None, "renewals": 0, "fine": None, "lost": False}
        loan["id"] = self.store.add_loan(loan)
        return {**loan, "title": b["title"], "name": m["name"]}

    def _check_limits(self, m: dict, on: date) -> None:
        rule = self.policy.rule(m["type"])
        mine = self.store.loans(open_only=True, member_id=m["id"])
        if len(mine) >= rule.max_books:
            raise LibraryError(f"{m['name']} already has {len(mine)} book(s); "
                               f"limit for {m['type']} is {rule.max_books}")
        late = [x for x in mine if _d(x["due"]) < on]
        if late:
            raise LibraryError(f"{m['name']} has an overdue book ({late[0]['acc']}, due "
                               f"{late[0]['due']}); return it first")
        bal = self.balance(m["id"])
        if self.policy.block_at_balance and bal >= self.policy.block_at_balance:
            raise LibraryError(f"{m['name']} owes Rs {bal:g} in fines "
                               f"(limit {self.policy.block_at_balance:g}); collect payment first")

    def return_book(self, acc, on) -> dict:
        on = _d(on)
        loan = self._open_loan(acc)
        if on < _d(loan["issued"]):
            raise LibraryError(f"return date {on} is before the issue date {loan['issued']}")
        m = self.member(loan["member_id"])
        late = self.policy.late_days(_d(loan["due"]), on)
        fine = self.policy.fine(_d(loan["due"]), on, m["type"])
        self.store.update_loan(loan["id"], returned=on.isoformat(), fine=fine)
        if fine:
            self.store.add_entry({"member_id": m["id"], "on": on.isoformat(), "kind": "fine",
                                  "amount": fine, "loan_id": loan["id"],
                                  "note": f"{acc} returned {late} day(s) late"})
        return {"acc": loan["acc"], "title": self.book(acc)["title"], "member_id": m["id"],
                "name": m["name"], "due": loan["due"], "late_days": late, "fine": fine,
                "balance": self.balance(m["id"])}

    def renew(self, acc, on) -> dict:
        on = _d(on)
        loan = self._open_loan(acc)
        m = self.member(loan["member_id"])
        if on > _d(loan["due"]):
            raise LibraryError(f"book {acc} was due {loan['due']}; overdue books cannot be renewed, "
                               "return it (and pay the fine) instead")
        rule = self.policy.rule(m["type"])
        if loan["renewals"] >= rule.max_renewals:
            raise LibraryError(f"book {acc} has already been renewed {loan['renewals']} time(s); "
                               f"limit for {m['type']} is {rule.max_renewals}")
        due = self.policy.due_date(on, m["type"])
        self.store.update_loan(loan["id"], due=due.isoformat(), renewals=loan["renewals"] + 1)
        return {"acc": loan["acc"], "name": m["name"], "due": due.isoformat(),
                "renewals": loan["renewals"] + 1}

    def mark_lost(self, acc, on) -> dict:
        on = _d(on)
        loan = self._open_loan(acc)
        m, b = self.member(loan["member_id"]), self.book(acc)
        fine = self.policy.fine(_d(loan["due"]), on, m["type"])
        self.store.update_loan(loan["id"], returned=on.isoformat(), fine=fine, lost=True)
        self.store.update_book(b["acc"], status="lost")
        charge = _money((b["price"] or 0) + fine)
        if charge:
            self.store.add_entry({"member_id": m["id"], "on": on.isoformat(), "kind": "lost",
                                  "amount": charge, "loan_id": loan["id"],
                                  "note": f"{acc} lost: price {b['price'] or 0:g} + fine {fine:g}"})
        return {"acc": b["acc"], "name": m["name"], "charge": charge, "balance": self.balance(m["id"])}

    def pay(self, mid, amount, on, waive=False, note="") -> dict:
        on, m = _d(on), self.member(mid)
        try:
            amount = float(amount)
        except ValueError:
            raise LibraryError(f"amount {amount!r} is not a number") from None
        if amount <= 0:
            raise LibraryError("amount must be more than zero")
        bal = self.balance(m["id"])
        if amount > bal + 1e-9:
            raise LibraryError(f"{m['name']} only owes Rs {bal:g}")
        self.store.add_entry({"member_id": m["id"], "on": on.isoformat(),
                              "kind": "waiver" if waive else "payment", "amount": -amount,
                              "loan_id": None, "note": note})
        return {"member_id": m["id"], "name": m["name"], "paid": amount, "balance": self.balance(m["id"])}

    def balance(self, mid) -> float:
        return _money(sum(e["amount"] for e in self.store.entries(member_id=mid)))

    # ---- bulk import (paper register -> CSV -> here) ---------------------
    def import_csv(self, kind: str, text: str) -> int:
        """kind: books (acc,title,author,price), members (id,name,type,group,phone) or
        loans (acc,member_id,issued,returned,fine_paid) — loans are replayed in date order, so
        fines for past late returns are charged (and settled when fine_paid is yes)."""
        rows = list(csv.DictReader(io.StringIO(text.strip())))
        need = {"books": ["acc", "title"], "members": ["id", "name", "type"],
                "loans": ["acc", "member_id", "issued"]}[kind]
        if not rows:
            raise LibraryError(f"{kind} CSV has no rows")
        missing = [c for c in need if c not in rows[0]]
        if missing:
            raise LibraryError(f"{kind} CSV is missing column(s): {', '.join(missing)}")
        numbered = list(enumerate(rows, start=2))
        if kind == "loans":
            events = []
            for line, r in numbered:
                try:
                    issued = _d(r["issued"])
                    returned = _d(r["returned"]) if (r.get("returned") or "").strip() else None
                except LibraryError as e:
                    raise LibraryError(f"loans CSV line {line}: {e}") from None
                events.append((issued, 1, line, r))
                if returned:
                    # same day: earlier loans come back before new issues; a same-day loan after
                    events.append((returned, 0 if returned > issued else 2, line, r))
            numbered = [(line, (k, r)) for _, k, line, r in sorted(events, key=lambda e: e[:3])]
        for line, r in numbered:
            try:
                if kind == "books":
                    self.add_book(r["acc"], r["title"], r.get("author"), r.get("price"))
                elif kind == "members":
                    self.add_member(r["id"], r["name"], r["type"], r.get("group"), r.get("phone"))
                elif r[0] == 1:
                    self.issue(r[1]["member_id"], r[1]["acc"], r[1]["issued"], enforce_limits=False)
                else:
                    res = self.return_book(r[1]["acc"], r[1]["returned"])
                    paid = (r[1].get("fine_paid") or "").strip().lower() in ("yes", "y", "1", "true")
                    if res["fine"] and paid:
                        self.pay(res["member_id"], res["fine"], r[1]["returned"], note="paid (register)")
            except (LibraryError, PolicyError) as e:
                raise LibraryError(f"{kind} CSV line {line}: {e}") from None
        return len(rows)

    # ---- reports -----------------------------------------------------------
    def _loan_view(self, loan, on: date) -> dict:
        b, m = self.book(loan["acc"]), self.member(loan["member_id"])
        due = _d(loan["due"])
        late = self.policy.late_days(due, on)
        return {"acc": b["acc"], "title": b["title"], "member_id": m["id"], "name": m["name"],
                "type": m["type"], "grp": m["grp"], "phone": m["phone"], "issued": loan["issued"],
                "due": loan["due"], "renewals": loan["renewals"], "days_left": (due - on).days,
                "late_days": late, "fine_so_far": self.policy.fine(due, on, m["type"]),
                "probably_lost": (on - due).days >= self.policy.lost_after_days}

    def on_loan(self, on) -> list[dict]:
        on = _d(on)
        return sorted((self._loan_view(x, on) for x in self.store.loans(open_only=True)),
                      key=lambda v: (v["days_left"], v["acc"]))

    def overdue(self, on) -> list[dict]:
        return [v for v in self.on_loan(on) if v["days_left"] < 0]

    def due_soon(self, on, days=3) -> list[dict]:
        return [v for v in self.on_loan(on) if 0 <= v["days_left"] <= days]

    def reminders(self, on) -> list[dict]:
        """Overdue books grouped by class/department, then member, with a ready-to-send message."""
        on = _d(on)
        by_member = defaultdict(list)
        for v in self.overdue(on):
            by_member[v["member_id"]].append(v)
        groups = defaultdict(list)
        for mid, books in by_member.items():
            m = self.member(mid)
            accrued = _money(sum(v["fine_so_far"] for v in books))
            owed = self.balance(mid)
            groups[m["grp"] or "(no group)"].append({
                "member_id": mid, "name": m["name"], "phone": m["phone"], "books": books,
                "fine_so_far": accrued, "unpaid": owed,
                "message": self._message(m, books, accrued, owed)})
        return [{"group": g, "members": sorted(ms, key=lambda x: x["name"].lower())}
                for g, ms in sorted(groups.items(), key=lambda kv: _natural(kv[0]))]

    def _message(self, m, books, accrued, owed) -> str:
        items = "; ".join(f"\"{v['title']}\" (due {_d(v['due']).strftime('%d %b')}, "
                          f"{v['late_days']} day{'s' if v['late_days'] != 1 else ''} late)" for v in books)
        n = len(books)
        text = (f"Dear {m['name']}, {n} library book{'s are' if n > 1 else ' is'} overdue: {items}.")
        if accrued:
            text += f" Fine so far: Rs {accrued:g}"
            text += f" (plus Rs {owed:g} unpaid from earlier)." if owed else "."
        text += f" Please return {'them' if n > 1 else 'it'} at the earliest. - {self.policy.name}"
        return text

    def member_report(self, mid, on) -> dict:
        on, m = _d(on), self.member(mid)
        loans = self.store.loans(member_id=m["id"])
        return {"member": m, "rule": self.policy.rule(m["type"]).__dict__,
                "on_loan": [self._loan_view(x, on) for x in loans if x["returned"] is None],
                "history": [{**x, "title": self.book(x["acc"])["title"]}
                            for x in loans if x["returned"] is not None],
                "entries": self.store.entries(member_id=m["id"]), "balance": self.balance(m["id"])}

    def search(self, query: str) -> list[dict]:
        q = query.strip().lower()
        holders = {x["acc"]: x for x in self.store.loans(open_only=True)}
        out = []
        for b in self.store.books():
            if q and q not in f"{b['acc']} {b['title']} {b['author']}".lower():
                continue
            loan = holders.get(b["acc"])
            state = b["status"] if b["status"] != "available" else (
                f"out to {loan['member_id']} till {loan['due']}" if loan else "on shelf")
            out.append({**b, "where": state})
        return out

    def stats(self, on, since=None) -> dict:
        on = _d(on)
        since = _d(since) if since else on.replace(day=1)
        books, loans, entries = self.store.books(), self.store.loans(), self.store.entries()
        period = [x for x in loans if since <= _d(x["issued"]) <= on]
        titles = Counter(self.book(x["acc"])["title"] for x in period)
        borrowed_ever = {x["acc"] for x in loans}
        overdue = self.overdue(on)
        owed = Counter()
        for e in entries:
            owed[e["member_id"]] += e["amount"]
        return {
            "since": since.isoformat(), "on": on.isoformat(),
            "books": len(books),
            "on_loan": sum(1 for x in loans if x["returned"] is None),
            "overdue": len(overdue),
            "probably_lost": sum(1 for v in overdue if v["probably_lost"]),
            "lost": sum(1 for b in books if b["status"] == "lost"),
            "never_borrowed": sum(1 for b in books if b["acc"] not in borrowed_ever),
            "issues_in_period": len(period),
            "returned_late_in_period": sum(1 for x in loans if x["returned"] and
                                           since <= _d(x["returned"]) <= on and (x["fine"] or 0) > 0),
            "fines_collected": _money(-sum(e["amount"] for e in entries if e["kind"] == "payment"
                                           and since <= _d(e["on"]) <= on)),
            "fines_outstanding": _money(sum(v for v in owed.values() if v > 0)),
            "top_titles": titles.most_common(5),
            "top_debtors": [(self.member(k)["name"], _money(v))
                            for k, v in owed.most_common(5) if v > 0],
        }

