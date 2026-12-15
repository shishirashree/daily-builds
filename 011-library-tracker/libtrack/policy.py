"""Lending rules: loan periods, due dates that skip closed days, and overdue fines.

Everything here is pure (no storage), so the same rules run in the CLI, the tests and the browser.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, timedelta

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


class PolicyError(ValueError):
    pass


@dataclass
class MemberRule:
    loan_days: int = 14        # how long a book may be kept
    max_books: int = 2         # how many books at once
    fine_per_day: float = 1.0  # rupees per late day
    max_renewals: int = 1


@dataclass
class Policy:
    name: str = "School Library"   # signs reminder messages
    rules: dict[str, MemberRule] = field(default_factory=lambda: {
        "student": MemberRule(14, 2, 1.0, 1),
        "staff": MemberRule(30, 5, 0.0, 2),
    })
    grace_days: int = 0            # late days forgiven before any fine
    fine_cap: float = 100.0        # max fine per loan (0 = no cap)
    fine_counts: str = "calendar"  # "calendar" days late, or only "open" days late
    closed_weekdays: list[str] = field(default_factory=lambda: ["sun"])
    holidays: list[str] = field(default_factory=list)  # ISO dates the library is shut
    block_at_balance: float = 50.0  # refuse new issues when unpaid fines reach this (0 = never)
    lost_after_days: int = 60       # overdue this long -> flagged as probably lost

    # ---- serialisation -------------------------------------------------
    def to_dict(self) -> dict:
        d = asdict(self)
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "Policy":
        d = dict(d)
        rules = {k: MemberRule(**v) for k, v in d.pop("rules", {}).items()} or None
        p = cls(**d) if rules is None else cls(rules=rules, **d)
        p.validate()
        return p

    def validate(self) -> None:
        if not self.rules:
            raise PolicyError("policy needs at least one member type")
        for name, r in self.rules.items():
            if r.loan_days < 1:
                raise PolicyError(f"{name}: loan_days must be at least 1")
            if r.max_books < 1:
                raise PolicyError(f"{name}: max_books must be at least 1")
            if r.fine_per_day < 0 or r.max_renewals < 0:
                raise PolicyError(f"{name}: fine_per_day and max_renewals cannot be negative")
        if self.fine_counts not in ("calendar", "open"):
            raise PolicyError('fine_counts must be "calendar" or "open"')
        bad = [w for w in self.closed_weekdays if w not in WEEKDAYS]
        if bad:
            raise PolicyError(f"unknown weekday(s) {bad}; use {', '.join(WEEKDAYS)}")
        if len(self.closed_weekdays) == 7:
            raise PolicyError("the library cannot be closed every day of the week")
        for h in self.holidays:
            try:
                date.fromisoformat(h)
            except ValueError:
                raise PolicyError(f"holiday {h!r} is not a YYYY-MM-DD date") from None
        if self.grace_days < 0 or self.fine_cap < 0 or self.block_at_balance < 0:
            raise PolicyError("grace_days, fine_cap and block_at_balance cannot be negative")

    def set(self, key: str, value: str) -> None:
        """Apply one `key=value` edit, e.g. `student.loan_days=21`, `holidays=2026-12-25,2027-01-01`."""
        if "." in key:
            mtype, attr = key.split(".", 1)
            rule = self.rules.setdefault(mtype, MemberRule())
            if attr not in MemberRule.__dataclass_fields__:
                raise PolicyError(f"unknown member setting {attr!r}")
            cast = float if attr == "fine_per_day" else int
            setattr(rule, attr, _num(value, cast, key))
        elif key in ("closed_weekdays", "holidays"):
            setattr(self, key, [v.strip().lower() for v in value.split(",") if v.strip()])
        elif key in ("fine_counts", "name"):
            setattr(self, key, value.strip())
        elif key in ("grace_days", "lost_after_days"):
            setattr(self, key, _num(value, int, key))
        elif key in ("fine_cap", "block_at_balance"):
            setattr(self, key, _num(value, float, key))
        else:
            raise PolicyError(f"unknown policy setting {key!r}")
        self.validate()

    # ---- rules -----------------------------------------------------------
    def rule(self, member_type: str) -> MemberRule:
        try:
            return self.rules[member_type]
        except KeyError:
            raise PolicyError(f"no lending rule for member type {member_type!r} "
                              f"(known: {', '.join(self.rules)})") from None

    def is_open(self, d: date) -> bool:
        return WEEKDAYS[d.weekday()] not in self.closed_weekdays and d.isoformat() not in self.holidays

    def next_open(self, d: date) -> date:
        for _ in range(400):
            if self.is_open(d):
                return d
            d += timedelta(days=1)
        raise PolicyError("no open day within a year; check holidays")

    def due_date(self, issued: date, member_type: str) -> date:
        """Issue date + loan period, pushed forward if the library is shut that day."""
        return self.next_open(issued + timedelta(days=self.rule(member_type).loan_days))

    def late_days(self, due: date, on: date) -> int:
        if on <= due:
            return 0
        if self.fine_counts == "calendar":
            return (on - due).days
        return sum(1 for i in range(1, (on - due).days + 1) if self.is_open(due + timedelta(days=i)))

    def fine(self, due: date, on: date, member_type: str) -> float:
        """Fine for a book due on `due` that comes back on `on`."""
        chargeable = max(0, self.late_days(due, on) - self.grace_days)
        amount = chargeable * self.rule(member_type).fine_per_day
        if self.fine_cap:
            amount = min(amount, self.fine_cap)
        return round(amount, 2)


def _num(value: str, cast, key: str):
    try:
        n = cast(value)
    except ValueError:
        raise PolicyError(f"{key} needs a number, got {value!r}") from None
    return n
