"""Command line: python -m medcal PRESCRIPTION.txt [-o reminders.ics] [--chart 7]"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date

from . import build_plan, parse, to_ics
from .ics import build_events
from .parse import PrescriptionError
from .report import chart_text, med_summary, summary_text


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        prog="medcal",
        description="Turn a plain-text prescription into calendar reminders (.ics), a dose checklist and refill dates.",
    )
    ap.add_argument("prescription", help="prescription text file ('-' for stdin)")
    ap.add_argument("-o", "--output", help="write the calendar to this .ics file")
    ap.add_argument("--start", help="first day (YYYY-MM-DD); overrides 'start:' in the file; default today")
    ap.add_argument("--separate", action="store_true", help="one event per medicine instead of one per time of day")
    ap.add_argument("--chart", type=int, metavar="DAYS", help="print a dose checklist for this many days")
    ap.add_argument("--markdown", action="store_true", help="print the checklist as Markdown (printable / paste into notes)")
    ap.add_argument("--json", action="store_true", help="print the summary as JSON")
    args = ap.parse_args(argv)

    try:
        text = sys.stdin.read() if args.prescription == "-" else open(args.prescription, encoding="utf-8").read()
    except OSError as exc:
        print(f"medcal: cannot read {args.prescription}: {exc.strerror}", file=sys.stderr)
        return 2
    try:
        start = date.fromisoformat(args.start) if args.start else None
    except ValueError:
        print(f"medcal: --start '{args.start}' is not a date (YYYY-MM-DD)", file=sys.stderr)
        return 2
    try:
        rx = parse(text)
        plan = build_plan(rx, start=start)
    except PrescriptionError as exc:
        print(f"medcal: {exc}", file=sys.stderr)
        return 1

    mode = "separate" if args.separate else "combined"
    events = build_events(plan, mode)
    if args.json:
        print(json.dumps({"start": plan.start.isoformat(), "medicines": med_summary(plan), "events": len(events),
                          "warnings": plan.warnings}, indent=2, ensure_ascii=False))
    else:
        print(summary_text(plan))
    if args.chart:
        if args.chart < 1 or args.chart > 366:
            print("medcal: --chart takes 1 to 366 days", file=sys.stderr)
            return 2
        print()
        print(chart_text(plan, plan.start, args.chart, markdown=args.markdown), end="")
    if args.output:
        with open(args.output, "w", encoding="utf-8", newline="") as f:
            f.write(to_ics(plan, mode, events=events))
        print(f"\nWrote {len(events)} calendar events to {args.output}. Import it into Google Calendar "
              "(Settings → Import), Apple Calendar or Outlook.", file=sys.stderr)
    return 0
