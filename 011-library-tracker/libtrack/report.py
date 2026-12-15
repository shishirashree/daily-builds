"""Plain-text and CSV renderings of the reports (used by the CLI; the browser renders JSON)."""

from __future__ import annotations

import csv
import io
from datetime import date


def _rs(x: float) -> str:
    return f"Rs {x:g}"


def table(rows: list[list], headers: list[str]) -> str:
    cells = [headers] + [["" if c is None else str(c) for c in r] for r in rows]
    widths = [max(len(r[i]) for r in cells) for i in range(len(headers))]
    line = lambda r: "  ".join(c.ljust(w) for c, w in zip(r, widths)).rstrip()
    return "\n".join([line(cells[0]), line(["-" * w for w in widths])] + [line(r) for r in cells[1:]])


def loans_table(views: list[dict]) -> str:
    if not views:
        return "(none)"
    rows = []
    for v in views:
        when = (f"{v['late_days']}d late" if v["days_left"] < 0 else
                "due today" if v["days_left"] == 0 else f"in {v['days_left']}d")
        flag = "  PROBABLY LOST" if v["probably_lost"] else ""
        rows.append([v["acc"], v["title"][:34], f"{v['name']} ({v['member_id']})", v["grp"],
                     v["due"], when + flag, _rs(v["fine_so_far"]) if v["fine_so_far"] else ""])
    return table(rows, ["Acc", "Title", "Member", "Group", "Due", "Status", "Fine"])


def loans_csv(views: list[dict]) -> str:
    out = io.StringIO()
    cols = ["acc", "title", "member_id", "name", "grp", "phone", "issued", "due", "late_days",
            "fine_so_far", "probably_lost"]
    w = csv.DictWriter(out, cols, extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    w.writerows(views)
    return out.getvalue()


def slips(groups: list[dict], on: date, library: str) -> str:
    """Printable overdue slips, one block per class/department, ready to hand to a class teacher."""
    if not groups:
        return f"No overdue books on {on.isoformat()}."
    parts = []
    for g in groups:
        parts.append("=" * 64)
        parts.append(f"{library} - overdue books - {g['group']} - as on {on.strftime('%d %b %Y')}")
        parts.append("=" * 64)
        for m in g["members"]:
            owed = f"  fine so far {_rs(m['fine_so_far'])}" if m["fine_so_far"] else ""
            if m["unpaid"]:
                owed += f", unpaid {_rs(m['unpaid'])}"
            parts.append(f"{m['name']} ({m['member_id']}){owed}")
            for v in m["books"]:
                lost = "  <- over 2 months, treat as lost?" if v["probably_lost"] else ""
                parts.append(f"   [{v['acc']}] {v['title']} - due {v['due']}, "
                             f"{v['late_days']} day(s) late{lost}")
        parts.append("")
    return "\n".join(parts).rstrip() + "\n"


def messages(groups: list[dict]) -> str:
    lines = []
    for g in groups:
        for m in g["members"]:
            lines.append(f"{m['phone'] or '(no phone)'}\t{m['message']}")
    return "\n".join(lines) + ("\n" if lines else "")


def member_text(r: dict) -> str:
    m, rule = r["member"], r["rule"]
    out = [f"{m['name']} ({m['id']}) - {m['type']}, {m['grp'] or 'no group'}, {m['phone'] or 'no phone'}"
           + ("" if m["active"] else "  [inactive]"),
           f"Limit {rule['max_books']} book(s) for {rule['loan_days']} days; fine {_rs(rule['fine_per_day'])}/day",
           f"Unpaid fines: {_rs(r['balance'])}", "", "On loan:", loans_table(r["on_loan"]), ""]
    out.append(f"Returned ({len(r['history'])}):")
    out.append(table([[h["acc"], h["title"][:34], h["issued"], h["returned"],
                       "LOST" if h["lost"] else (_rs(h["fine"]) if h["fine"] else "")]
                      for h in r["history"][-10:]], ["Acc", "Title", "Issued", "Returned", "Fine"])
               if r["history"] else "(none)")
    if r["entries"]:
        out += ["", "Fines and payments:",
                table([[e["on"], e["kind"], f"{e['amount']:+g}", e["note"] or ""] for e in r["entries"]],
                      ["Date", "Kind", "Amount", "Note"])]
    return "\n".join(out)


def stats_text(s: dict) -> str:
    out = [f"Library at a glance, {s['since']} to {s['on']}",
           f"  books {s['books']}  |  on loan {s['on_loan']}  |  overdue {s['overdue']}"
           f" ({s['probably_lost']} probably lost)  |  lost {s['lost']}  |  never borrowed {s['never_borrowed']}",
           f"  issued this period {s['issues_in_period']}  |  returned late {s['returned_late_in_period']}",
           f"  fines collected {_rs(s['fines_collected'])}  |  still owed {_rs(s['fines_outstanding'])}"]
    if s["top_titles"]:
        out.append("  most borrowed: " + "; ".join(f"{t} x{n}" for t, n in s["top_titles"]))
    if s["top_debtors"]:
        out.append("  owe the most: " + "; ".join(f"{n} {_rs(a)}" for n, a in s["top_debtors"]))
    return "\n".join(out)
