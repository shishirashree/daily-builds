"""Monthly summaries, rule suggestions and output formats."""

from __future__ import annotations

import csv
import io
import json
from collections import defaultdict
from dataclasses import dataclass, field

from .statement import Transaction

UNCATEGORIZED = "Uncategorized"


def fmt_money(paise: int, cur: str = "₹") -> str:
    """Indian digit grouping: 1,23,456.78"""
    sign = "-" if paise < 0 else ""
    rupees, p = divmod(abs(paise), 100)
    s = str(rupees)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups + [tail])
    return f"{sign}{cur}{s}.{p:02d}"


@dataclass
class MonthSummary:
    month: str
    spent: dict[str, int] = field(default_factory=dict)  # category -> net paise out (refunds subtracted)
    received: dict[str, int] = field(default_factory=dict)  # income category -> paise in
    skipped: int = 0  # paise moved in (skip) categories, either direction
    count: int = 0

    @property
    def total_spent(self) -> int:
        return sum(self.spent.values())

    @property
    def total_received(self) -> int:
        return sum(self.received.values())


def summarize(txns: list[Transaction], flags: dict[str, str]) -> list[MonthSummary]:
    """Group by month. Credits in a spending category are refunds and reduce it;
    credits that match no rule count as 'Other money in'."""
    months: dict[str, MonthSummary] = {}
    for t in txns:
        m = months.setdefault(t.month, MonthSummary(t.month))
        m.count += 1
        flag = flags.get(t.category, "")
        if flag == "skip":
            m.skipped += abs(t.amount)
        elif flag == "in" or (t.category == UNCATEGORIZED and t.amount > 0):
            name = t.category if flag == "in" else "Other money in"
            m.received[name] = m.received.get(name, 0) + t.amount
        else:
            m.spent[t.category] = m.spent.get(t.category, 0) - t.amount
    for m in months.values():
        m.spent = dict(sorted(m.spent.items(), key=lambda kv: (-kv[1], kv[0])))
        m.received = dict(sorted(m.received.items(), key=lambda kv: (-kv[1], kv[0])))
    return [months[k] for k in sorted(months)]


def combined(summaries: list[MonthSummary]) -> MonthSummary:
    total = MonthSummary("all")
    for m in summaries:
        total.count += m.count
        total.skipped += m.skipped
        for k, v in m.spent.items():
            total.spent[k] = total.spent.get(k, 0) + v
        for k, v in m.received.items():
            total.received[k] = total.received.get(k, 0) + v
    total.spent = dict(sorted(total.spent.items(), key=lambda kv: (-kv[1], kv[0])))
    total.received = dict(sorted(total.received.items(), key=lambda kv: (-kv[1], kv[0])))
    return total


@dataclass
class Suggestion:
    payee: str
    count: int
    total: int  # paise out (positive) for uncategorized debits
    example: str
    rule: str


def suggest_rules(txns: list[Transaction], limit: int = 10) -> list[Suggestion]:
    """Biggest uncategorized payees by money out, with a ready-to-paste rule line."""
    groups: dict[str, list[Transaction]] = defaultdict(list)
    for t in txns:
        if t.category == UNCATEGORIZED and t.amount < 0:
            key = t.payee or t.vpa or t.description[:30]
            groups[key].append(t)
    out = []
    for payee, items in groups.items():
        total = -sum(t.amount for t in items)
        vpa = items[0].vpa
        if t_payee_ok(payee):
            rule = f"Category name here: payee={payee}"
        else:
            rule = f"Category name here: vpa={vpa}" if vpa else f"Category name here: {payee}"
        out.append(Suggestion(payee, len(items), total, items[0].description, rule))
    out.sort(key=lambda s: (-s.total, s.payee))
    return out[:limit]


def t_payee_ok(payee: str) -> bool:
    return bool(payee) and "@" not in payee and "," not in payee and "&" not in payee


def top_payees(txns: list[Transaction], flags: dict[str, str], limit: int = 8) -> list[tuple[str, int, int]]:
    totals: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for t in txns:
        if t.amount < 0 and flags.get(t.category, "") != "skip":
            key = t.payee or t.description[:30]
            totals[key][0] += -t.amount
            totals[key][1] += 1
    ranked = sorted(totals.items(), key=lambda kv: (-kv[1][0], kv[0]))
    return [(k, v[0], v[1]) for k, v in ranked[:limit]]


def bar(value: int, maximum: int, width: int = 24) -> str:
    if maximum <= 0 or value <= 0:
        return ""
    eighths = round(value / maximum * width * 8)
    full, rem = divmod(eighths, 8)
    return "█" * full + ("" if rem == 0 else " ▏▎▍▌▋▊▉"[rem])


def render_text(txns: list[Transaction], flags: dict[str, str], cur: str = "₹", show_suggestions: bool = True) -> str:
    summaries = summarize(txns, flags)
    lines: list[str] = []
    first, last = min(t.date for t in txns), max(t.date for t in txns)
    lines.append(f"{len(txns)} transactions, {first:%d %b %Y} to {last:%d %b %Y}")
    blocks = summaries + ([combined(summaries)] if len(summaries) > 1 else [])
    for m in blocks:
        title = "All months" if m.month == "all" else _month_name(m.month)
        net = m.total_received - m.total_spent
        lines += ["", f"== {title} ==",
                  f"Spent {fmt_money(m.total_spent, cur)}   Received {fmt_money(m.total_received, cur)}   "
                  f"Net {'+' if net >= 0 else ''}{fmt_money(net, cur)}"]
        if m.spent:
            width = max(len(k) for k in m.spent)
            top = max(m.spent.values())
            total = sum(v for v in m.spent.values() if v > 0)  # shares of gross spending
            for cat, v in m.spent.items():
                pct = f"{v / total * 100:5.1f}%" if total > 0 and v > 0 else "     "
                lines.append(f"  {cat:<{width}}  {fmt_money(v, cur):>14}  {pct}  {bar(v, top)}")
        if m.received:
            lines.append("  money in:")
            for cat, v in m.received.items():
                lines.append(f"    {cat}: {fmt_money(v, cur)}")
        if m.skipped:
            lines.append(f"  (excluded from totals: {fmt_money(m.skipped, cur)} in skip categories)")
    lines += ["", "Top payees (money out):"]
    for name, total, count in top_payees(txns, flags):
        lines.append(f"  {name[:32]:<32} {fmt_money(total, cur):>14}  x{count}")
    unc = [t for t in txns if t.category == UNCATEGORIZED and t.amount < 0]
    if unc and show_suggestions:
        lines += ["", f"{len(unc)} spending transaction(s) matched no rule "
                  f"({fmt_money(-sum(t.amount for t in unc), cur)}). Add lines like these to your rules file:"]
        for s in suggest_rules(txns, 8):
            lines.append(f"  {s.rule:<48} # {s.count}x, {fmt_money(s.total, cur)}")
    return "\n".join(lines)


def render_markdown(txns: list[Transaction], flags: dict[str, str], cur: str = "₹") -> str:
    out = []
    for m in summarize(txns, flags):
        net = m.total_received - m.total_spent
        out += [f"### {_month_name(m.month)}", "",
                f"Spent **{fmt_money(m.total_spent, cur)}** · Received **{fmt_money(m.total_received, cur)}** · "
                f"Net **{'+' if net >= 0 else ''}{fmt_money(net, cur)}**", "",
                "| Category | Spent | Share |", "|---|---:|---:|"]
        gross = sum(v for v in m.spent.values() if v > 0)
        for cat, v in m.spent.items():
            share = f"{v / gross * 100:.1f}%" if gross > 0 and v > 0 else ""
            out.append(f"| {cat} | {fmt_money(v, cur)} | {share} |")
        out.append("")
    return "\n".join(out)


def to_json(txns: list[Transaction], flags: dict[str, str]) -> dict:
    summaries = summarize(txns, flags)
    return {
        "months": [
            {"month": m.month, "spent": m.spent, "received": m.received, "skipped": m.skipped,
             "total_spent": m.total_spent, "total_received": m.total_received, "count": m.count}
            for m in summaries
        ],
        "transactions": [
            {"line": t.line, "date": t.date.isoformat(), "description": t.description, "amount": t.amount,
             "payee": t.payee, "vpa": t.vpa, "channel": t.channel, "category": t.category, "rule": t.rule}
            for t in txns
        ],
        "suggestions": [
            {"payee": s.payee, "count": s.count, "total": s.total, "rule": s.rule} for s in suggest_rules(txns)
        ],
        "top_payees": [{"payee": p, "total": v, "count": c} for p, v, c in top_payees(txns, flags)],
        "flags": flags,
    }


def to_csv(txns: list[Transaction]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["date", "description", "payee", "upi_id", "channel", "amount", "category", "matched_rule"])
    for t in txns:
        w.writerow([t.date.isoformat(), t.description, t.payee, t.vpa, t.channel,
                    f"{t.amount / 100:.2f}", t.category, t.rule])
    return buf.getvalue()


def _month_name(ym: str) -> str:
    import datetime as _dt
    y, m = map(int, ym.split("-"))
    return _dt.date(y, m, 1).strftime("%B %Y")


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2)
