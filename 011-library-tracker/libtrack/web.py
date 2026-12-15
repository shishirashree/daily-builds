"""Browser entry point (index.html runs this through Pyodide).

The page keeps the whole library as JSON in localStorage; each call loads it into a MemoryStore,
runs the same Library code the CLI uses, and hands back the new state plus every report as JSON.
A failed action leaves the previous state untouched.
"""

from __future__ import annotations

import json

from .library import Library, LibraryError
from .policy import PolicyError
from .store import MemoryStore


def seed(books_csv: str, members_csv: str, loans_csv: str, today: str) -> str:
    """Build a fresh library from the three sample CSVs (register import)."""
    lib = Library(MemoryStore())
    lib.policy.holidays = ["2026-12-25"]
    lib.policy.name = "Sunrise School Library"
    lib.save_policy()
    for kind, text in (("books", books_csv), ("members", members_csv), ("loans", loans_csv)):
        lib.import_csv(kind, text)
    return view(lib.store.to_json(), today)


def act(state: str, action: str, args_json: str, today: str) -> str:
    lib = Library(MemoryStore(json.loads(state)))
    a = json.loads(args_json)
    try:
        if action == "issue":
            r = lib.issue(a["member"], a["acc"], today)
            msg = f"Issued “{r['title']}” to {r['name']}, due back {r['due']}."
        elif action == "return":
            r = lib.return_book(a["acc"], today)
            msg = (f"Returned “{r['title']}” from {r['name']}: {r['late_days']} day(s) late, "
                   f"fine Rs {r['fine']:g}." if r["fine"] else f"Returned “{r['title']}” on time.")
        elif action == "renew":
            r = lib.renew(a["acc"], today)
            msg = f"Renewed {r['acc']} for {r['name']}, now due {r['due']}."
        elif action == "lost":
            r = lib.mark_lost(a["acc"], today)
            msg = f"{r['acc']} marked lost; {r['name']} charged Rs {r['charge']:g}."
        elif action == "pay":
            r = lib.pay(a["member"], a["amount"], today, waive=bool(a.get("waive")))
            msg = f"{'Waived' if a.get('waive') else 'Received'} Rs {r['paid']:g}; {r['name']} owes Rs {r['balance']:g}."
        elif action == "add_book":
            r = lib.add_book(a["acc"], a["title"], a.get("author", ""), a.get("price") or 0)
            msg = f"Added book {r['acc']}."
        elif action == "add_member":
            r = lib.add_member(a["id"], a["name"], a["type"], a.get("grp", ""), a.get("phone", ""))
            msg = f"Added member {r['name']}."
        elif action == "import":
            n = lib.import_csv(a["kind"], a["text"])
            msg = f"Imported {n} {a['kind']} row(s)."
        elif action == "policy":
            for k, v in a["set"].items():
                lib.policy.set(k, str(v))
            lib.save_policy()
            msg = "Rules saved. Existing due dates stay as issued."
        else:
            raise LibraryError(f"unknown action {action}")
    except (LibraryError, PolicyError, KeyError, ValueError) as e:
        return json.dumps({"error": str(e) if not isinstance(e, KeyError) else f"missing {e}"})
    out = json.loads(view(lib.store.to_json(), today))
    out["message"] = msg
    return json.dumps(out, ensure_ascii=False)


def view(state: str, today: str) -> str:
    try:
        lib = Library(MemoryStore(json.loads(state)))
        groups = lib.reminders(today)
        data = {
            "state": state, "today": today, "policy": lib.policy.to_dict(),
            "on_loan": lib.on_loan(today), "reminders": groups, "stats": lib.stats(today),
            "books": lib.search(""),
            "members": [{**m, "balance": lib.balance(m["id"]),
                         "out": len(lib.store.loans(open_only=True, member_id=m["id"]))}
                        for m in lib.store.members()],
        }
    except (LibraryError, PolicyError, ValueError) as e:
        return json.dumps({"error": str(e)})
    return json.dumps(data, ensure_ascii=False)
