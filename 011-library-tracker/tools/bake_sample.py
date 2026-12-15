"""Re-bake the sample library into index.html so the page shows it before Pyodide loads.

Run after changing the samples or the core:  python3 tools/bake_sample.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from libtrack import web  # noqa: E402

SAMPLE_DATE = "2026-12-15"
texts = {k: (ROOT / "samples" / f"{k}.csv").read_text(encoding="utf-8") for k in ("books", "members", "loans")}
result = web.seed(texts["books"], texts["members"], texts["loans"], SAMPLE_DATE)
page = (ROOT / "index.html").read_text(encoding="utf-8")
safe = lambda s: s.replace("</", "<\\/")
page = re.sub(r"const SAMPLE_CSV = .*?;\n", lambda m: "const SAMPLE_CSV = " + safe(json.dumps(texts)) + ";\n", page, count=1)
page = re.sub(r"const SAMPLE_RESULT = .*?;\n", lambda m: "const SAMPLE_RESULT = " + safe(result) + ";\n", page, count=1)
(ROOT / "index.html").write_text(page, encoding="utf-8")
print(f"baked {len(result)} bytes into index.html")
