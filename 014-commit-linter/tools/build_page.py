"""Bake the sample messages and their reports into index.html so the page shows a result instantly.

Run after changing the rules or samples:  python tools/build_page.py
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from cclint import web  # noqa: E402


def read(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as fh:
        return fh.read()


samples = {
    "bad": read("samples", "messages", "bad-everything.txt"),
    "plain": read("samples", "messages", "plain-english.txt"),
    "good": read("samples", "messages", "good.txt"),
    "log": read("samples", "history.txt"),
}
page = read("tools", "page.html")
js = lambda s: s.replace("</", "<\\/")  # noqa: E731
page = (page.replace("__SAMPLES__", js(json.dumps(samples, ensure_ascii=False)))
            .replace("__CHECK__", js(web.check(samples["bad"])))
            .replace("__LOG__", js(web.history(samples["log"]))))
with open(os.path.join(ROOT, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(page)
print("wrote index.html")
