"""Editable, plain-text categorisation rules.

Format (one category per line, the same category may appear on several lines):

    # comment
    Food & Dining: swiggy, zomato, re:\\bdomino'?s\\b
    Rent (out): payee=Priya Nair & amount>=15000
    Salary (in): salary, payee=Acme Technologies Pvt Ltd
    Own accounts (skip): vpa=me@okaxis

A term is one or more conditions joined by '&' (all must hold):

    swiggy            word match in narration / payee / UPI ID (case-insensitive)
    re:<regex>        regular expression on the same text
    payee=<name>      exact payee name (case-insensitive)
    vpa=<id>          UPI ID; '@ybl' style values match the end of the ID
    channel=<UPI|CARD|ATM|NEFT|IMPS|RTGS|AUTODEBIT|CHEQUE|INTEREST|OTHER>
    amount>N, >=, <, <=, =   absolute amount in rupees

Category flags: (in) only money coming in, (out) only money going out,
(skip) excluded from totals (e.g. moving money between your own accounts).
The first matching rule wins; your rules are checked before the built-in ones.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Callable, Iterable

from .statement import Transaction


class RuleError(ValueError):
    pass


Condition = Callable[[Transaction, str], bool]


@dataclass
class Rule:
    category: str
    flag: str  # "", "in", "out", "skip"
    term: str
    conditions: list[Condition]
    source: str  # "yours" or "built-in"
    line: int

    def matches(self, t: Transaction, text: str) -> bool:
        if self.flag == "in" and t.amount < 0:
            return False
        if self.flag == "out" and t.amount > 0:
            return False
        return all(c(t, text) for c in self.conditions)


def _word_condition(word: str) -> Condition:
    pattern = re.compile(r"(?<![a-z0-9])" + re.escape(word.lower()) + r"(?![a-z0-9])")
    return lambda t, text: bool(pattern.search(text))


def _amount_condition(op: str, value: str, where: str) -> Condition:
    try:
        paise = int((Decimal(value.replace(",", "")) * 100).quantize(Decimal("1")))
    except InvalidOperation:
        raise RuleError(f"{where}: '{value}' is not a number") from None
    ops = {
        ">": lambda a: a > paise, ">=": lambda a: a >= paise, "<": lambda a: a < paise,
        "<=": lambda a: a <= paise, "=": lambda a: a == paise,
    }
    check = ops[op]
    return lambda t, text: check(abs(t.amount))


def parse_condition(raw: str, where: str) -> Condition:
    s = raw.strip()
    low = s.lower()
    if not s:
        raise RuleError(f"{where}: empty condition")
    if low.startswith("re:"):
        try:
            rx = re.compile(s[3:].strip(), re.I)
        except re.error as exc:
            raise RuleError(f"{where}: bad regular expression {s[3:].strip()!r} ({exc})") from None
        return lambda t, text: bool(rx.search(text))
    m = re.fullmatch(r"amount\s*(>=|<=|>|<|=)\s*(\S+)", low)
    if m:
        return _amount_condition(m.group(1), m.group(2), where)
    m = re.fullmatch(r"(payee|vpa|channel)\s*=\s*(.+)", s, flags=re.I)
    if m:
        key, val = m.group(1).lower(), m.group(2).strip().lower()
        if key == "payee":
            return lambda t, text: t.payee.lower() == val
        if key == "vpa":
            if val.startswith("@"):
                return lambda t, text: t.vpa.endswith(val)
            return lambda t, text: t.vpa == val
        return lambda t, text: t.channel.lower() == val
    return _word_condition(s)


def _split_terms(body: str) -> list[str]:
    """Split on commas that are not inside (), [] or {} so regexes like a{2,3} survive."""
    terms, buf, depth = [], "", 0
    for ch in body:
        if ch in "({[":
            depth += 1
        elif ch in ")}]" and depth:
            depth -= 1
        if ch == "," and depth == 0:
            terms.append(buf)
            buf = ""
        else:
            buf += ch
    terms.append(buf)
    return [t.strip() for t in terms if t.strip()]


def parse_rules(text: str, source: str = "yours") -> list[Rule]:
    rules: list[Rule] = []
    for n, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        where = f"rules line {n}" if source == "yours" else f"built-in rules line {n}"
        if ":" not in line:
            raise RuleError(f"{where}: expected 'Category: term, term' but got {line!r}")
        head, body = line.split(":", 1)
        m = re.fullmatch(r"(.+?)\s*(?:\((in|out|skip)\))?", head.strip(), flags=re.I)
        category = m.group(1).strip() if m else ""
        flag = (m.group(2) or "").lower() if m else ""
        if not category:
            raise RuleError(f"{where}: missing category name")
        if category.lower() == "uncategorized":
            raise RuleError(f"{where}: 'Uncategorized' is reserved")
        terms = _split_terms(body)
        if not terms:
            raise RuleError(f"{where}: category '{category}' has no terms")
        for term in terms:
            conds = [parse_condition(c, where) for c in term.split("&")]
            rules.append(Rule(category, flag, term, conds, source, n))
    return rules


def category_flags(rules: Iterable[Rule]) -> dict[str, str]:
    """A category's flag is the first one declared for it."""
    flags: dict[str, str] = {}
    for r in rules:
        flags.setdefault(r.category, r.flag)
        if r.flag and not flags[r.category]:
            flags[r.category] = r.flag
    return flags


def match_text(t: Transaction) -> str:
    return f"{t.description} {t.payee} {t.vpa}".lower()


def categorize(transactions: list[Transaction], rules: list[Rule]) -> None:
    """Set .category and .rule on each transaction in place."""
    for t in transactions:
        text = match_text(t)
        t.category, t.rule = "Uncategorized", ""
        for r in rules:
            if r.matches(t, text):
                t.category = r.category
                t.rule = f"{r.term} ({r.source}, line {r.line})"
                break
