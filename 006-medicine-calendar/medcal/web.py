"""Entry point used by the browser version (index.html runs this via Pyodide).

Returns a JSON string so the JavaScript side never has to touch Python objects.
"""

from __future__ import annotations

import json
from datetime import date

from .ics import build_events, to_ics
from .parse import PrescriptionError, parse
from .report import chart_data, med_summary
from .schedule import build_plan


def run(text: str, today: str, mode: str = "combined", days: int = 7) -> str:
    try:
        rx = parse(text)
        plan = build_plan(rx, today=date.fromisoformat(today))
        events = build_events(plan, mode)
        ics = to_ics(plan, mode, events=events)
    except (PrescriptionError, ValueError) as exc:
        return json.dumps({"error": str(exc), "line": getattr(exc, "line", None)})
    return json.dumps(
        {
            "patient": plan.settings.patient,
            "start": plan.start.isoformat(),
            "medicines": med_summary(plan),
            "days": chart_data(plan, plan.start, days),
            "events": len(events),
            "warnings": plan.warnings,
            "ics": ics,
        },
        ensure_ascii=False,
    )
