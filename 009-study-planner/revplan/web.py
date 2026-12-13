"""Entry point for the browser version (index.html runs this via Pyodide). Returns JSON text."""

from __future__ import annotations

import json
from datetime import date

from .ics import to_ics
from .parse import SyllabusError, parse
from .report import to_csv, to_data
from .schedule import build_plan


def run(text: str, today: str) -> str:
    try:
        ref = date.fromisoformat(today)
        plan = build_plan(parse(text, ref), ref)
    except (SyllabusError, ValueError) as exc:
        return json.dumps({"error": str(exc), "line": getattr(exc, "line", None)})
    data = to_data(plan)
    data["ics"] = to_ics(plan)
    data["csv"] = to_csv(plan)
    return json.dumps(data, ensure_ascii=False)
