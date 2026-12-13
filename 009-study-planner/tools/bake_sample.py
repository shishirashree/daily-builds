"""Re-bake the sample result into index.html so the page shows a plan before Pyodide loads.

    python3 tools/bake_sample.py
"""
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from revplan import ics as ics_mod  # noqa: E402
from revplan.web import run  # noqa: E402

text = (ROOT / "samples" / "endsem.txt").read_text(encoding="utf-8")
fixed = datetime(2026, 12, 13, tzinfo=timezone.utc)
orig = ics_mod.to_ics
ics_mod.to_ics = lambda plan, alarm=10, stamp=None: orig(plan, alarm, fixed)  # stable DTSTAMP, so re-baking is diff-free
import revplan.web as web  # noqa: E402
web.to_ics = ics_mod.to_ics
result = run(text, "2026-12-13")
page = (ROOT / "index.html").read_text(encoding="utf-8")
page = re.sub(r"const SAMPLE_TEXT = .*?;\n", lambda m: "const SAMPLE_TEXT = " + json.dumps(text, ensure_ascii=False) + ";\n", page, count=1)
page = re.sub(r"const SAMPLE_RESULT = .*?;\n", lambda m: "const SAMPLE_RESULT = " + result.replace("</", "<\\/") + ";\n", page, count=1)
(ROOT / "index.html").write_text(page, encoding="utf-8")
print(f"baked {len(result)} bytes into index.html")
