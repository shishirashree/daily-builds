"""Command line: python -m revplan syllabus.txt [options]"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date

from .ics import to_ics
from .parse import SyllabusError, parse, parse_date
from .report import agenda, summary, to_csv, to_data
from .schedule import build_plan


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="revplan", description="Build a spaced-repetition study plan from a syllabus and exam dates.")
    ap.add_argument("file", help="syllabus text file, or - for stdin")
    ap.add_argument("--days", type=int, default=7, help="days of agenda to print (default 7)")
    ap.add_argument("--all", action="store_true", help="print the agenda for every day up to the last exam")
    ap.add_argument("--from", dest="from_", metavar="DATE", help="start the printed agenda at this date")
    ap.add_argument("--today", metavar="DATE", help="pretend today is DATE (used for 'start: today')")
    ap.add_argument("--ics", metavar="FILE", help="write a calendar file with every sitting and exam")
    ap.add_argument("--csv", metavar="FILE", help="write every sitting as CSV (for a spreadsheet)")
    ap.add_argument("--json", action="store_true", help="print the whole plan as JSON instead of text")
    ap.add_argument("--alarm", type=int, default=10, help="calendar reminder this many minutes before (0 = none)")
    args = ap.parse_args(argv)

    try:
        today = parse_date(args.today) if args.today else date.today()
        text = sys.stdin.read() if args.file == "-" else open(args.file, encoding="utf-8-sig").read()
        plan = build_plan(parse(text, today), today)
        from_ = parse_date(args.from_, today) if args.from_ else None
    except OSError as exc:
        print(f"revplan: {exc}", file=sys.stderr)
        return 2
    except SyllabusError as exc:
        print(f"revplan: {exc}", file=sys.stderr)
        return 1

    if args.ics:
        with open(args.ics, "w", encoding="utf-8", newline="") as f:
            f.write(to_ics(plan, alarm=args.alarm))
    if args.csv:
        with open(args.csv, "w", encoding="utf-8", newline="") as f:
            f.write(to_csv(plan))
    if args.json:
        print(json.dumps(to_data(plan), indent=2, ensure_ascii=False))
        return 0
    print(summary(plan))
    text = agenda(plan, None if args.all else args.days, from_)
    if text:
        print("\n" + text)
    for path, what in ((args.ics, "calendar"), (args.csv, "CSV")):
        if path:
            print(f"\nWrote {what} to {path}", file=sys.stderr)
    return 3 if any(p.uncovered for p in plan.subjects.values()) else 0
