"""Parse an expenses CSV and compute each person's net balance.

All money is handled as integer minor units (paise / cents) so that
rounding never makes the books drift by a stray 0.01.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Iterable, TextIO

REQUIRED_COLUMNS = ("paid_by", "amount", "split")


class LedgerError(ValueError):
    """Raised for malformed input, with a line number where possible."""


def to_minor(text: str, *, line: int | None = None) -> int:
    """Convert '1,234.50' / '₹999' / '12' into integer minor units (paise)."""
    cleaned = text.strip().replace(",", "").replace("₹", "").replace("$", "")
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        raise LedgerError(_where(line) + f"not a valid amount: {text!r}") from None
    if not value.is_finite():
        raise LedgerError(_where(line) + f"not a valid amount: {text!r}")
    return int((value * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def format_minor(amount: int, currency: str = "₹") -> str:
    sign = "-" if amount < 0 else ""
    amount = abs(amount)
    return f"{sign}{currency}{amount // 100:,}.{amount % 100:02d}"


def _where(line: int | None) -> str:
    return f"line {line}: " if line is not None else ""


@dataclass
class Expense:
    paid_by: str
    amount: int  # minor units
    shares: dict[str, int]  # person -> minor units they owe for this expense
    description: str = ""
    date: str = ""
    line: int | None = None


@dataclass
class Ledger:
    expenses: list[Expense] = field(default_factory=list)
    people: list[str] = field(default_factory=list)

    def balances(self) -> dict[str, int]:
        """Net position per person: positive = should receive, negative = owes."""
        bal = {p: 0 for p in self.people}
        for e in self.expenses:
            bal[e.paid_by] += e.amount
            for person, owed in e.shares.items():
                bal[person] -= owed
        return bal

    def total_spent(self) -> int:
        return sum(e.amount for e in self.expenses)

    def consumed(self) -> dict[str, int]:
        """How much of the group's spending each person actually 'used'."""
        out = {p: 0 for p in self.people}
        for e in self.expenses:
            for person, owed in e.shares.items():
                out[person] += owed
        return out


def split_equal(amount: int, members: list[str]) -> dict[str, int]:
    return split_weighted(amount, {m: 1 for m in members})


def split_weighted(amount: int, weights: dict[str, int | Decimal]) -> dict[str, int]:
    """Split amount by weights; leftover paise go to the largest remainders.

    Ties are broken by member order, so results are deterministic and the
    parts always add up to exactly `amount`.
    """
    total_w = sum(Decimal(w) for w in weights.values())
    if total_w <= 0:
        raise LedgerError("split weights must add up to more than zero")
    raw = {m: Decimal(amount) * Decimal(w) / total_w for m, w in weights.items()}
    parts = {m: int(v) for m, v in raw.items()}  # truncate toward zero
    leftover = amount - sum(parts.values())
    order = sorted(weights, key=lambda m: (-(raw[m] - parts[m]), list(weights).index(m)))
    for m in order[:leftover]:
        parts[m] += 1
    return parts


def parse_split(spec: str, amount: int, everyone: list[str], *, line: int | None = None) -> dict[str, int]:
    """Interpret the `split` column.

    * ``all``                       – equal split among everyone in the file
    * ``Asha;Ravi;Meera``           – equal split among those people
    * ``Asha:2;Ravi:1``             – split by shares/weights (2:1)
    * ``Asha=200;Ravi=250``         – exact amounts (must add up to the total)
    * ``all-Ravi`` / ``all-Ravi;Meera`` – everyone except the listed people
    """
    spec = spec.strip()
    if not spec:
        raise LedgerError(_where(line) + "empty split column")

    low = spec.lower()
    if low == "all":
        return split_equal(amount, everyone)
    if low.startswith("all-"):
        excluded = {p.strip() for p in spec[4:].split(";") if p.strip()}
        unknown = excluded - set(everyone)
        if unknown:
            raise LedgerError(_where(line) + f"unknown people in exclusion: {', '.join(sorted(unknown))}")
        members = [p for p in everyone if p not in excluded]
        if not members:
            raise LedgerError(_where(line) + "split excludes everyone")
        return split_equal(amount, members)

    items = [s.strip() for s in spec.split(";") if s.strip()]
    has_eq = any("=" in s for s in items)
    has_colon = any(":" in s for s in items)
    if has_eq and has_colon:
        raise LedgerError(_where(line) + "cannot mix exact (=) and share (:) splits in one row")

    if has_eq:
        parts: dict[str, int] = {}
        for item in items:
            if "=" not in item:
                raise LedgerError(_where(line) + f"exact split needs name=amount for every person, got {item!r}")
            name, value = (x.strip() for x in item.split("=", 1))
            parts[name] = parts.get(name, 0) + to_minor(value, line=line)
        if sum(parts.values()) != amount:
            raise LedgerError(
                _where(line)
                + f"exact split adds up to {format_minor(sum(parts.values()), '')} "
                f"but the amount is {format_minor(amount, '')}"
            )
        return parts

    if has_colon:
        weights: dict[str, Decimal] = {}
        for item in items:
            if ":" not in item:
                raise LedgerError(_where(line) + f"share split needs name:weight for every person, got {item!r}")
            name, value = (x.strip() for x in item.split(":", 1))
            try:
                w = Decimal(value)
            except InvalidOperation:
                raise LedgerError(_where(line) + f"bad share weight {value!r}") from None
            if w < 0:
                raise LedgerError(_where(line) + f"negative share weight for {name}")
            weights[name] = weights.get(name, Decimal(0)) + w
        return split_weighted(amount, weights)

    # plain list -> equal split; de-duplicate while preserving order
    members = list(dict.fromkeys(items))
    return split_equal(amount, members)


def _split_names(spec: str) -> list[str]:
    low = spec.strip().lower()
    if low == "all" or low.startswith("all-"):
        return []
    names = []
    for item in spec.split(";"):
        item = item.strip()
        if not item:
            continue
        for sep in ("=", ":"):
            if sep in item:
                item = item.split(sep, 1)[0].strip()
                break
        names.append(item)
    return names


def load_ledger(source: TextIO | str, *, people: Iterable[str] = ()) -> Ledger:
    """Read an expenses CSV (file object or CSV text).

    Columns: ``paid_by, amount, split`` are required; ``date`` and
    ``description`` are optional. Blank lines and rows whose first cell
    starts with ``#`` are ignored. ``people`` adds members who appear in no
    row (they still count for ``all`` splits).
    """
    if isinstance(source, str):
        source = io.StringIO(source)
    rows = list(csv.reader(source))
    # find header (skip leading blanks/comments)
    idx = 0
    while idx < len(rows) and (not any(c.strip() for c in rows[idx]) or rows[idx][0].lstrip().startswith("#")):
        idx += 1
    if idx >= len(rows):
        raise LedgerError("the CSV is empty")
    header = [h.strip().lower() for h in rows[idx]]
    missing = [c for c in REQUIRED_COLUMNS if c not in header]
    if missing:
        raise LedgerError(f"missing required column(s): {', '.join(missing)} (found: {', '.join(header)})")
    col = {name: header.index(name) for name in header}

    raw: list[tuple[int, dict[str, str]]] = []
    for offset, row in enumerate(rows[idx + 1 :], start=idx + 2):
        if not any(c.strip() for c in row) or row[0].lstrip().startswith("#"):
            continue
        rec = {name: (row[i].strip() if i < len(row) else "") for name, i in col.items()}
        raw.append((offset, rec))

    # Everyone = explicit people + payers + anyone named in a split, in first-seen order.
    everyone: list[str] = list(dict.fromkeys(p.strip() for p in people if p.strip()))
    for _, rec in raw:
        for name in [rec["paid_by"], *_split_names(rec["split"])]:
            if name and name not in everyone:
                everyone.append(name)

    ledger = Ledger(people=everyone)
    for line, rec in raw:
        if not rec["paid_by"]:
            raise LedgerError(f"line {line}: paid_by is empty")
        amount = to_minor(rec["amount"], line=line)
        if amount < 0:
            raise LedgerError(f"line {line}: amount must not be negative (record refunds as a separate row)")
        shares = parse_split(rec["split"], amount, everyone, line=line)
        ledger.expenses.append(
            Expense(
                paid_by=rec["paid_by"],
                amount=amount,
                shares=shares,
                description=rec.get("description", ""),
                date=rec.get("date", ""),
                line=line,
            )
        )
    return ledger
