"""libtrack: a library register for small school/community libraries (SQLite file, no server)."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

from . import report
from .library import Library, LibraryError
from .policy import PolicyError
from .store import SqliteStore


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="libtrack", description=__doc__)
    p.add_argument("--db", default="library.db", help="SQLite file (default: library.db)")
    p.add_argument("--today", help="pretend today is YYYY-MM-DD (back-filling, testing)")
    sub = p.add_subparsers(dest="cmd", required=True)

    imp = sub.add_parser("import", help="load books / members / past loans from a CSV")
    imp.add_argument("kind", choices=["books", "members", "loans"])
    imp.add_argument("file")

    b = sub.add_parser("add-book", help="add one book (copy)")
    b.add_argument("acc"); b.add_argument("title")
    b.add_argument("--author", default=""); b.add_argument("--price", default="0")
    m = sub.add_parser("add-member", help="add one member")
    m.add_argument("id"); m.add_argument("name"); m.add_argument("type")
    m.add_argument("--group", default=""); m.add_argument("--phone", default="")
    d = sub.add_parser("deactivate", help="mark a member as left (keeps history and dues)")
    d.add_argument("member")

    i = sub.add_parser("issue", help="lend a book"); i.add_argument("member"); i.add_argument("acc")
    for name, h in [("return", "take a book back and charge any fine"), ("renew", "extend a loan"),
                    ("lost", "close a loan as lost and charge the price")]:
        sub.add_parser(name, help=h).add_argument("acc")
    pay = sub.add_parser("pay", help="record a fine payment (or --waive it)")
    pay.add_argument("member"); pay.add_argument("amount")
    pay.add_argument("--waive", action="store_true"); pay.add_argument("--note", default="")

    o = sub.add_parser("overdue", help="all overdue books, most late first")
    o.add_argument("--csv", action="store_true")
    ds = sub.add_parser("due-soon", help="books due in the next few days")
    ds.add_argument("--days", type=int, default=3)
    sub.add_parser("on-loan", help="everything currently out")
    r = sub.add_parser("reminders", help="overdue slips per class, or messages to send")
    r.add_argument("--format", choices=["slips", "messages", "csv"], default="slips")
    sub.add_parser("member", help="one member's loans, history and dues").add_argument("id")
    sub.add_parser("find", help="search books by title, author or accession no.").add_argument("query")
    st = sub.add_parser("stats", help="totals, most borrowed, fines")
    st.add_argument("--since", help="start of period (default: 1st of this month)")
    pol = sub.add_parser("policy", help="show or change lending rules")
    pol.add_argument("set", nargs="*", metavar="KEY=VALUE",
                     help="e.g. student.loan_days=21 fine_cap=50 holidays=2026-12-25,2027-01-26")
    return p


def run(argv: list[str] | None = None, out=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        today = date.fromisoformat(args.today) if args.today else date.today()
    except ValueError:
        print(f"error: --today {args.today!r} is not YYYY-MM-DD", file=sys.stderr)
        return 2
    store = SqliteStore(args.db)
    try:
        lib = Library(store)
        text = dispatch(lib, args, today)
        store.commit()
    except (LibraryError, PolicyError, OSError) as e:
        store.db.rollback()
        print(f"error: {e}", file=sys.stderr)
        return 1
    if text:
        print(text, file=out or sys.stdout, end="" if text.endswith("\n") else "\n")
    return 0


def dispatch(lib: Library, a, today: date) -> str:
    c = a.cmd
    if c == "import":
        n = lib.import_csv(a.kind, Path(a.file).read_text(encoding="utf-8-sig"))
        return f"imported {n} {a.kind} row(s)"
    if c == "add-book":
        b = lib.add_book(a.acc, a.title, a.author, a.price)
        return f"added [{b['acc']}] {b['title']}"
    if c == "add-member":
        m = lib.add_member(a.id, a.name, a.type, a.group, a.phone)
        return f"added {m['name']} ({m['id']}), {m['type']}"
    if c == "deactivate":
        m = lib.member(a.member)
        lib.store.update_member(m["id"], active=False)
        return f"{m['name']} marked inactive; unpaid fines {lib.balance(m['id']):g}"
    if c == "issue":
        x = lib.issue(a.member, a.acc, today)
        return f"issued [{x['acc']}] {x['title']} to {x['name']} - due back {x['due']}"
    if c == "return":
        x = lib.return_book(a.acc, today)
        if x["fine"]:
            return (f"returned [{x['acc']}] {x['title']} from {x['name']}: {x['late_days']} day(s) late, "
                    f"fine Rs {x['fine']:g} (total unpaid Rs {x['balance']:g})")
        return f"returned [{x['acc']}] {x['title']} from {x['name']}, on time"
    if c == "renew":
        x = lib.renew(a.acc, today)
        return f"renewed [{x['acc']}] for {x['name']} - now due {x['due']} (renewal {x['renewals']})"
    if c == "lost":
        x = lib.mark_lost(a.acc, today)
        return f"[{x['acc']}] marked lost; charged {x['name']} Rs {x['charge']:g} (unpaid Rs {x['balance']:g})"
    if c == "pay":
        x = lib.pay(a.member, a.amount, today, waive=a.waive, note=a.note)
        verb = "waived" if a.waive else "received"
        return f"{verb} Rs {x['paid']:g} for {x['name']}; still owes Rs {x['balance']:g}"
    if c == "overdue":
        v = lib.overdue(today)
        return report.loans_csv(v) if a.csv else f"Overdue on {today}: {len(v)}\n" + report.loans_table(v)
    if c == "due-soon":
        v = lib.due_soon(today, a.days)
        return f"Due in the next {a.days} day(s): {len(v)}\n" + report.loans_table(v)
    if c == "on-loan":
        v = lib.on_loan(today)
        return f"On loan: {len(v)}\n" + report.loans_table(v)
    if c == "reminders":
        groups = lib.reminders(today)
        if a.format == "messages":
            return report.messages(groups)
        if a.format == "csv":
            return report.loans_csv([b for g in groups for m in g["members"] for b in m["books"]])
        return report.slips(groups, today, lib.policy.name)
    if c == "member":
        return report.member_text(lib.member_report(a.id, today))
    if c == "find":
        hits = lib.search(a.query)
        return report.table([[b["acc"], b["title"][:40], b["author"], b["where"]] for b in hits],
                            ["Acc", "Title", "Author", "Where"]) if hits else "no matching books"
    if c == "stats":
        return report.stats_text(lib.stats(today, a.since))
    if c == "policy":
        for kv in a.set:
            if "=" not in kv:
                raise PolicyError(f"expected KEY=VALUE, got {kv!r}")
            lib.policy.set(*kv.split("=", 1))
        if a.set:
            lib.save_policy()
        return json.dumps(lib.policy.to_dict(), indent=2)
    raise AssertionError(c)


def main() -> None:
    sys.exit(run())
