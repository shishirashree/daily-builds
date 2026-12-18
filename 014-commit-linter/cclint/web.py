"""Entry points for the browser version (index.html runs these via Pyodide). Return JSON strings."""

from __future__ import annotations

import json

from .config import ConfigError, parse_toml
from .fix import fix_message
from .history import lint_many, parse_oneline, summarize
from .lint import lint, report_dict


def _cfg(config_toml: str):
    return parse_toml(config_toml or "")


def check(message: str, config_toml: str = "") -> str:
    try:
        cfg = _cfg(config_toml)
    except ConfigError as exc:
        return json.dumps({"error": str(exc)})
    r = lint(message, cfg)
    d = report_dict(r)
    d["lines"] = r.commit.lines
    fixed, changes = fix_message(message, cfg)
    d["fixed"] = fixed if changes else None
    d["changes"] = changes
    d["fixed_ok"] = lint(fixed, cfg).ok if changes else None
    return json.dumps(d, ensure_ascii=False)


def history(oneline: str, config_toml: str = "") -> str:
    try:
        cfg = _cfg(config_toml)
        cfg.allow_fixup = False
        commits = parse_oneline(oneline)
    except (ConfigError, ValueError) as exc:
        return json.dumps({"error": str(exc)})
    if not commits:
        return json.dumps({"error": "paste the output of: git log --oneline -n 30"})
    entries = lint_many(commits, cfg)
    rows = []
    for e in entries:
        r = e.report
        fixed, _ = fix_message(r.commit.raw, cfg)
        rows.append({
            "sha": e.sha, "header": r.commit.header, "ok": r.ok, "skipped": r.skipped,
            "issues": [{"rule": i.rule, "severity": i.severity, "message": i.message} for i in r.issues],
            "fixed": fixed if fixed != r.commit.raw else None,
        })
    return json.dumps({"summary": summarize(entries), "commits": rows}, ensure_ascii=False)
