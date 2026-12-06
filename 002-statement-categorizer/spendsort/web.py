"""Entry point for the browser version (index.html runs this via Pyodide).

Returns a JSON string so the JavaScript side never touches Python objects.
"""

from __future__ import annotations

import json

from . import build_rules
from .report import to_csv, to_json
from .rules import RuleError, categorize, category_flags
from .statement import StatementError, load_statement


def run(statement_text: str, rules_text: str = "", use_defaults: bool = True) -> str:
    try:
        statement = load_statement(statement_text)
        rules = build_rules(rules_text, use_defaults=bool(use_defaults))
    except (StatementError, RuleError) as exc:
        return json.dumps({"error": str(exc)})
    categorize(statement.transactions, rules)
    result = to_json(statement.transactions, category_flags(rules))
    result["columns"] = statement.columns
    result["skipped"] = len(statement.skipped)
    result["csv"] = to_csv(statement.transactions)
    return json.dumps(result, ensure_ascii=False)
