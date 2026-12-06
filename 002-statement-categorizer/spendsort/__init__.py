"""spendsort: categorize bank/UPI statement CSVs and summarize monthly spending."""

from .rules import RuleError, categorize, category_flags, parse_rules
from .statement import StatementError, Transaction, load_statement

__all__ = [
    "RuleError", "StatementError", "Transaction", "categorize", "category_flags", "load_statement",
    "parse_rules", "build_rules",
]
__version__ = "1.0.0"


def build_rules(user_rules: str = "", use_defaults: bool = True):
    """User rules first (they win), then the built-in starter rules."""
    from .default_rules import DEFAULT_RULES

    rules = parse_rules(user_rules, "yours") if user_rules else []
    if use_defaults:
        rules += parse_rules(DEFAULT_RULES, "built-in")
    return rules
