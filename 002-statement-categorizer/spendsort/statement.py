"""Read bank / UPI statement CSVs into a uniform list of transactions.

Indian bank exports differ in almost every detail: a few lines of account
preamble before the header, "Withdrawal Amt." vs "Debit" vs a single "Amount"
column with a Dr/Cr marker, dd/mm/yy vs 12-Oct-2026, "1,23,456.00" grouping,
and footer rows like "Closing balance". This module finds the header row,
maps whatever the columns are called onto date / description / debit /
credit, and converts every amount to integer paise.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from .upi import parse_narration


class StatementError(ValueError):
    """Raised for input we cannot make sense of; the message is user-facing."""


@dataclass
class Transaction:
    line: int  # 1-based line number in the source file
    date: date
    description: str
    amount: int  # paise; negative = money out (debit), positive = money in (credit)
    payee: str = ""
    vpa: str = ""
    channel: str = ""
    category: str = ""
    rule: str = ""  # the rule term that matched, for explainability
    extra: dict = field(default_factory=dict)

    @property
    def month(self) -> str:
        return self.date.strftime("%Y-%m")

    @property
    def is_debit(self) -> bool:
        return self.amount < 0


# Column aliases, compared after normalise_header(). Order = preference.
DATE_COLS = ["txn date", "transaction date", "tran date", "date", "posting date", "value date", "value dt"]
DESC_COLS = [
    "narration", "description", "particulars", "transaction details", "transaction remarks",
    "remarks", "details", "transaction description",
]
DEBIT_COLS = [
    "withdrawal amt", "withdrawal amount", "withdrawal", "withdrawals", "debit", "debit amount",
    "debits", "dr", "dr amount", "amount debited", "paid out",
]
CREDIT_COLS = [
    "deposit amt", "deposit amount", "deposit", "deposits", "credit", "credit amount", "credits",
    "cr", "cr amount", "amount credited", "paid in",
]
AMOUNT_COLS = ["amount", "transaction amount", "txn amount", "amt"]
TYPE_COLS = ["dr/cr", "cr/dr", "type", "transaction type", "txn type", "debit/credit", "dr / cr"]

DATE_FORMATS = [
    "%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y", "%d-%m-%y", "%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d",
    "%d %b %Y", "%d-%b-%Y", "%d-%b-%y", "%d %b %y", "%d %B %Y", "%d-%B-%Y", "%b %d, %Y",
    "%Y/%m/%d",
]


def normalise_header(h: str) -> str:
    h = h.strip().lower().replace("﻿", "")
    h = re.sub(r"\((?:inr|rs\.?|₹)\)|\b(?:inr|rs)\b|₹", " ", h)
    h = h.replace(".", " ").replace("_", " ")
    return re.sub(r"\s+", " ", h).strip()


def parse_date(text: str) -> date | None:
    s = text.strip()
    if not s:
        return None
    s = s.split()[0] if re.match(r"\d{4}-\d{2}-\d{2}[ T]\d", s) else s  # drop a time part
    s = re.sub(r"\s+\d{1,2}:\d{2}(:\d{2})?(\s*[AP]M)?$", "", s, flags=re.I)
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def parse_amount(text: str) -> tuple[int, str]:
    """Return (paise >= 0 or signed, marker) where marker is 'dr', 'cr' or ''.

    Accepts '1,23,456.78', '₹ 500', 'Rs.500', '500.00 Dr', '(500)', '-500', ''.
    An empty cell is 0. Raises ValueError for anything else.
    """
    s = text.strip()
    marker = ""
    m = re.search(r"\s*\b(dr|cr)\.?$", s, flags=re.I)
    if m:
        marker = m.group(1).lower()
        s = s[: m.start()].strip()
    negative = False
    if s.startswith("(") and s.endswith(")"):
        negative, s = True, s[1:-1]
    s = re.sub(r"^(?:rs\.?|inr|₹)\s*", "", s, flags=re.I).replace(",", "").replace(" ", "")
    if s.startswith("-"):
        negative, s = True, s[1:]
    elif s.startswith("+"):
        s = s[1:]
    if s in ("", "-"):
        return 0, marker
    try:
        value = Decimal(s)
    except InvalidOperation:
        raise ValueError(f"not an amount: {text.strip()!r}") from None
    if not value.is_finite():
        raise ValueError(f"not an amount: {text.strip()!r}")
    paise = int((value * 100).quantize(Decimal("1")))
    return (-paise if negative else paise), marker


def _find(headers: list[str], aliases: list[str]) -> int | None:
    for alias in aliases:
        for i, h in enumerate(headers):
            if h == alias:
                return i
    return None


@dataclass
class Layout:
    date: int
    desc: int
    debit: int | None = None
    credit: int | None = None
    amount: int | None = None
    kind: int | None = None

    def describe(self, raw: list[str]) -> dict:
        name = lambda i: raw[i].strip() if i is not None else None  # noqa: E731
        return {k: name(getattr(self, k)) for k in ("date", "desc", "debit", "credit", "amount", "kind") if getattr(self, k) is not None}


def detect_layout(row: list[str]) -> Layout | None:
    headers = [normalise_header(c) for c in row]
    d, t = _find(headers, DATE_COLS), _find(headers, DESC_COLS)
    if d is None or t is None:
        return None
    layout = Layout(date=d, desc=t, debit=_find(headers, DEBIT_COLS), credit=_find(headers, CREDIT_COLS))
    if layout.debit is None and layout.credit is None:
        layout.amount = _find(headers, AMOUNT_COLS)
        if layout.amount is None:
            return None
        layout.kind = _find(headers, TYPE_COLS)
    return layout


@dataclass
class Statement:
    transactions: list[Transaction]
    skipped: list[tuple[int, str]]  # (line, reason) for non-transaction rows
    columns: dict


def _sniff_rows(text: str) -> list[list[str]]:
    sample = "\n".join(text.splitlines()[:40])
    delimiter = ","
    try:
        delimiter = csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        pass
    return list(csv.reader(io.StringIO(text), delimiter=delimiter))


def load_statement(text: str) -> Statement:
    text = text.lstrip("﻿")
    if not text.strip():
        raise StatementError("the statement is empty")
    rows = _sniff_rows(text)
    layout, header_idx = None, -1
    for i, row in enumerate(rows[:60]):
        layout = detect_layout(row)
        if layout:
            header_idx = i
            break
    if layout is None:
        raise StatementError(
            "could not find a header row with a date column, a description/narration column and "
            "either debit+credit columns or an amount column (looked at the first 60 lines)"
        )
    columns = layout.describe(rows[header_idx])
    txns: list[Transaction] = []
    skipped: list[tuple[int, str]] = []
    for i in range(header_idx + 1, len(rows)):
        row, line = rows[i], i + 1
        if not any(c.strip() for c in row):
            continue
        cell = lambda idx: row[idx] if idx is not None and idx < len(row) else ""  # noqa: E731
        when = parse_date(cell(layout.date))
        if when is None:
            first = next((c.strip() for c in row if c.strip()), "")
            skipped.append((line, f"no date ({first[:40]})"))
            continue
        try:
            amount = _row_amount(layout, cell)
        except ValueError as exc:
            raise StatementError(f"line {line}: {exc}") from None
        if amount == 0:
            skipped.append((line, "zero amount"))
            continue
        desc = re.sub(r"\s+", " ", cell(layout.desc)).strip()
        info = parse_narration(desc)
        txns.append(Transaction(line, when, desc, amount, payee=info.payee, vpa=info.vpa, channel=info.channel))
    if not txns:
        raise StatementError("found the header row but no transactions with a valid date below it")
    return Statement(txns, skipped, columns)


def _row_amount(layout: Layout, cell) -> int:
    if layout.amount is None:
        debit, _ = parse_amount(cell(layout.debit))
        credit, _ = parse_amount(cell(layout.credit))
        if debit and credit:
            raise ValueError("both a debit and a credit amount on one row")
        return credit if credit else -abs(debit)
    value, marker = parse_amount(cell(layout.amount))
    if layout.kind is not None:
        kind = cell(layout.kind).strip().lower()
        if kind.startswith(("dr", "debit", "d", "withdraw")):
            marker = "dr"
        elif kind.startswith(("cr", "credit", "c", "deposit")):
            marker = "cr"
    if marker == "dr":
        return -abs(value)
    if marker == "cr":
        return abs(value)
    return value  # signed amount column: negative = money out
