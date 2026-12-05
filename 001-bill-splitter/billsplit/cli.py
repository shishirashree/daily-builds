"""Command-line interface: python -m billsplit expenses.csv"""

from __future__ import annotations

import argparse
import json
import sys

from .ledger import LedgerError, format_minor, load_ledger
from .settle import apply_transfers, naive_transfer_count, settle


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="billsplit",
        description="Split shared expenses and settle up with the fewest possible transfers.",
    )
    p.add_argument("csv", help="expenses CSV (columns: date, description, paid_by, amount, split); '-' for stdin")
    p.add_argument("--strategy", choices=["auto", "optimal", "greedy"], default="auto",
                   help="auto = provably minimal for up to 18 people, greedy beyond (default: auto)")
    p.add_argument("--currency", default="₹", help="currency symbol for output (default: ₹)")
    p.add_argument("--people", default="",
                   help="extra semicolon-separated members who paid nothing but share 'all' rows")
    p.add_argument("--format", choices=["text", "markdown", "json"], default="text", dest="fmt")
    return p


def render_text(ledger, balances, transfers, cur: str) -> str:
    consumed = ledger.consumed()
    paid = {p: 0 for p in ledger.people}
    for e in ledger.expenses:
        paid[e.paid_by] += e.amount
    width = max([len(p) for p in ledger.people] + [6])
    lines = [
        f"{len(ledger.expenses)} entries, total {format_minor(ledger.total_spent(), cur)}",
        "",
        f"{'Person':<{width}}  {'Paid':>12}  {'Share':>12}  {'Balance':>12}",
        "-" * (width + 42),
    ]
    for person in sorted(ledger.people, key=lambda x: (-balances[x], x)):
        b = balances[person]
        tag = "gets back" if b > 0 else ("owes" if b < 0 else "settled")
        lines.append(
            f"{person:<{width}}  {format_minor(paid[person], cur):>12}  "
            f"{format_minor(consumed[person], cur):>12}  {format_minor(b, cur):>12}  {tag}"
        )
    lines.append("")
    if not transfers:
        lines.append("Everyone is already square. Nothing to pay.")
    else:
        lines.append(f"Settle up in {len(transfers)} transfer(s):")
        for t in transfers:
            lines.append(f"  {t.debtor} -> {t.creditor}: {format_minor(t.amount, cur)}")
        naive = naive_transfer_count(ledger.expenses)
        if naive > len(transfers):
            lines.append(f"  (settling pair-by-pair would take {naive} transfers)")
    return "\n".join(lines)


def render_markdown(ledger, balances, transfers, cur: str) -> str:
    out = [
        f"**{len(ledger.expenses)} entries, total {format_minor(ledger.total_spent(), cur)}**",
        "",
        "| Person | Balance |",
        "|---|---:|",
    ]
    for person in sorted(ledger.people, key=lambda x: (-balances[x], x)):
        out.append(f"| {person} | {format_minor(balances[person], cur)} |")
    out += ["", "**Settle up:**", ""]
    if not transfers:
        out.append("- Everyone is already square.")
    for t in transfers:
        out.append(f"- {t.debtor} pays {t.creditor} **{format_minor(t.amount, cur)}**")
    return "\n".join(out)


def render_json(ledger, balances, transfers) -> str:
    return json.dumps(
        {
            "total": ledger.total_spent() / 100,
            "balances": {p: balances[p] / 100 for p in ledger.people},
            "transfers": [{"from": t.debtor, "to": t.creditor, "amount": t.amount / 100} for t in transfers],
        },
        indent=2,
        ensure_ascii=False,
    )


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    extra = [p for p in args.people.split(";") if p.strip()]
    try:
        if args.csv == "-":
            ledger = load_ledger(sys.stdin, people=extra)
        else:
            with open(args.csv, newline="", encoding="utf-8-sig") as fh:
                ledger = load_ledger(fh, people=extra)
    except FileNotFoundError:
        print(f"error: file not found: {args.csv}", file=sys.stderr)
        return 2
    except LedgerError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    balances = ledger.balances()
    transfers = settle(balances, args.strategy)
    leftover = apply_transfers(balances, transfers)
    assert all(v == 0 for v in leftover.values()), "internal error: transfers do not settle the books"

    if args.fmt == "json":
        print(render_json(ledger, balances, transfers))
    elif args.fmt == "markdown":
        print(render_markdown(ledger, balances, transfers, args.currency))
    else:
        print(render_text(ledger, balances, transfers, args.currency))
    return 0


if __name__ == "__main__":
    sys.exit(main())
