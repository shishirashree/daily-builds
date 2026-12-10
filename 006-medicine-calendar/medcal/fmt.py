"""Small formatting helpers shared by the summary, chart and calendar output."""

from __future__ import annotations

from fractions import Fraction

VULGAR = {
    Fraction(1, 2): "½",
    Fraction(1, 4): "¼",
    Fraction(3, 4): "¾",
    Fraction(1, 3): "⅓",
    Fraction(2, 3): "⅔",
}
VULGAR_IN = {v: k for k, v in VULGAR.items()}

PLURAL = {
    "tab": "tabs",
    "cap": "caps",
    "drop": "drops",
    "puff": "puffs",
    "unit": "units",
    "sachet": "sachets",
    "injection": "injections",
}


def parse_qty(text: str) -> Fraction:
    """'1', '1.5', '1/2', '½', '1½' -> Fraction."""
    text = text.strip()
    if text and text[-1] in VULGAR_IN:
        whole = text[:-1]
        return (Fraction(int(whole)) if whole else Fraction(0)) + VULGAR_IN[text[-1]]
    return Fraction(text)


def fmt_qty(q: Fraction) -> str:
    whole = q.numerator // q.denominator
    rest = q - whole
    if rest == 0:
        return str(whole)
    if rest in VULGAR:
        return (str(whole) if whole else "") + VULGAR[rest]
    return f"{float(q):g}"


def fmt_amount(q: Fraction, unit: str) -> str:
    word = PLURAL.get(unit, unit) if q > 1 else unit
    return f"{fmt_qty(q)} {word}"


def fmt_minutes(minutes: int) -> str:
    minutes %= 1440
    return f"{minutes // 60:02d}:{minutes % 60:02d}"
