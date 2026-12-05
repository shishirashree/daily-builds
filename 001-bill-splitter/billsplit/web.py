"""Entry point used by the browser version (index.html runs this via Pyodide).

Returns a JSON string so the JavaScript side never has to touch Python objects.
"""

from __future__ import annotations

import json

from .ledger import LedgerError, load_ledger
from .settle import apply_transfers, naive_transfer_count, settle, settle_greedy


def run(csv_text: str, strategy: str = "auto", people: str = "") -> str:
    extra = [p for p in people.split(";") if p.strip()]
    try:
        ledger = load_ledger(csv_text, people=extra)
        balances = ledger.balances()
        transfers = settle(balances, strategy)
    except (LedgerError, ValueError) as exc:
        return json.dumps({"error": str(exc)})
    if any(apply_transfers(balances, transfers).values()):
        return json.dumps({"error": "internal error: transfers do not settle the books"})
    paid = {p: 0 for p in ledger.people}
    for e in ledger.expenses:
        paid[e.paid_by] += e.amount
    consumed = ledger.consumed()
    return json.dumps(
        {
            "entries": len(ledger.expenses),
            "total": ledger.total_spent(),
            "people": [
                {"name": p, "paid": paid[p], "share": consumed[p], "balance": balances[p]}
                for p in ledger.people
            ],
            "transfers": [{"from": t.debtor, "to": t.creditor, "amount": t.amount} for t in transfers],
            "pairwise": naive_transfer_count(ledger.expenses),
            "greedy": len(settle_greedy(balances)),
        },
        ensure_ascii=False,
    )
