"""Command-line interface: python3 -m spendsort statement.csv [options]"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import build_rules
from .default_rules import DEFAULT_RULES
from .report import dumps, render_markdown, render_text, to_csv, to_json
from .rules import RuleError, categorize, category_flags
from .statement import StatementError, load_statement


def read_text(path: str) -> str:
    if path == "-":
        return sys.stdin.read()
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="spendsort",
        description="Categorize a bank/UPI statement CSV with editable rules and print a monthly spend summary.",
    )
    p.add_argument("statement", nargs="?", help="statement CSV exported from your bank ('-' for stdin)")
    p.add_argument("-r", "--rules", action="append", default=[], help="your rules file (repeatable; checked before built-in rules)")
    p.add_argument("--no-defaults", action="store_true", help="do not use the built-in starter rules")
    p.add_argument("-f", "--format", choices=["text", "markdown", "json", "csv"], default="text",
                   help="text summary (default), markdown, json, or csv = every transaction with its category")
    p.add_argument("-m", "--month", action="append", default=[], help="only these months, e.g. 2026-10 (repeatable)")
    p.add_argument("-o", "--output", help="write to this file instead of stdout")
    p.add_argument("--currency", default="₹", help="currency symbol for display (default ₹)")
    p.add_argument("--init-rules", metavar="FILE", help="write the built-in rules to FILE as a starting point, then exit")
    p.add_argument("--explain", action="store_true", help="text format: also list each transaction with the rule that matched")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.init_rules:
        dest = Path(args.init_rules)
        if dest.exists():
            print(f"error: {dest} already exists; not overwriting", file=sys.stderr)
            return 2
        dest.write_text("# spendsort rules: 'Category: term, term'. See README for the syntax.\n" + DEFAULT_RULES, encoding="utf-8")
        print(f"wrote {dest}; edit it and pass it with --rules {dest} --no-defaults")
        return 0
    if not args.statement:
        build_parser().print_usage(sys.stderr)
        print("error: give a statement CSV (or --init-rules FILE)", file=sys.stderr)
        return 2
    try:
        statement = load_statement(read_text(args.statement))
        user_rules = "\n".join(read_text(r) for r in args.rules)
        rules = build_rules(user_rules, use_defaults=not args.no_defaults)
    except FileNotFoundError as exc:
        print(f"error: file not found: {exc.filename}", file=sys.stderr)
        return 2
    except (StatementError, RuleError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    txns = statement.transactions
    if args.month:
        txns = [t for t in txns if t.month in set(args.month)]
        if not txns:
            print(f"error: no transactions in {', '.join(args.month)}", file=sys.stderr)
            return 1
    categorize(txns, rules)
    flags = category_flags(rules)
    if args.format == "json":
        out = dumps(to_json(txns, flags))
    elif args.format == "csv":
        out = to_csv(txns)
    elif args.format == "markdown":
        out = render_markdown(txns, flags, args.currency)
    else:
        out = render_text(txns, flags, args.currency)
        if args.explain:
            out += "\n\nEvery transaction:\n" + "\n".join(
                f"  {t.date} {t.amount / 100:>11.2f}  {t.category:<20} {t.payee[:24]:<24} <- {t.rule or 'no rule'}"
                for t in txns
            )
        if statement.skipped:
            out += f"\n\n(ignored {len(statement.skipped)} non-transaction row(s), e.g. line {statement.skipped[0][0]}: {statement.skipped[0][1]})"
    if args.output:
        Path(args.output).write_text(out + ("" if out.endswith("\n") else "\n"), encoding="utf-8")
        print(f"wrote {args.output}")
    else:
        print(out)
    return 0
