import itertools
import json
import random
from pathlib import Path

import pytest

from billsplit.cli import main
from billsplit.ledger import LedgerError, format_minor, load_ledger, parse_split, split_weighted, to_minor
from billsplit.settle import (
    apply_transfers,
    naive_transfer_count,
    settle,
    settle_greedy,
    settle_optimal,
    zero_sum_groups,
)

SAMPLE = Path(__file__).resolve().parent.parent / "samples" / "goa_trip.csv"


# ---------- money handling ----------

@pytest.mark.parametrize(
    "text,expected",
    [("12", 1200), ("1,234.50", 123450), ("₹999", 99900), ("0.005", 1), (" 7.1 ", 710)],
)
def test_to_minor(text, expected):
    assert to_minor(text) == expected


def test_to_minor_rejects_garbage():
    with pytest.raises(LedgerError):
        to_minor("abc", line=3)


def test_format_minor():
    assert format_minor(123456) == "₹1,234.56"
    assert format_minor(-5) == "-₹0.05"
    assert format_minor(100, "$") == "$1.00"


def test_split_weighted_always_adds_up():
    parts = split_weighted(100, {"a": 1, "b": 1, "c": 1})
    assert sum(parts.values()) == 100
    assert sorted(parts.values()) == [33, 33, 34]
    assert parts["a"] == 34  # ties broken by order -> deterministic


def test_split_weighted_largest_remainder():
    parts = split_weighted(1000, {"a": 2, "b": 1})
    assert parts == {"a": 667, "b": 333}


# ---------- split column ----------

EVERYONE = ["A", "B", "C", "D"]


def test_split_all_and_exclusion():
    assert parse_split("all", 400, EVERYONE) == {p: 100 for p in EVERYONE}
    assert parse_split("all-D", 300, EVERYONE) == {"A": 100, "B": 100, "C": 100}
    assert parse_split("ALL-C;D", 200, EVERYONE) == {"A": 100, "B": 100}


def test_split_list_shares_exact():
    assert parse_split("A;B", 500, EVERYONE) == {"A": 250, "B": 250}
    assert parse_split("A:3;B:1", 400, EVERYONE) == {"A": 300, "B": 100}
    assert parse_split("A=1.50;B=2.50", 400, EVERYONE) == {"A": 150, "B": 250}


def test_split_errors():
    with pytest.raises(LedgerError, match="adds up to"):
        parse_split("A=1;B=1", 500, EVERYONE, line=4)
    with pytest.raises(LedgerError, match="mix"):
        parse_split("A=1;B:1", 200, EVERYONE)
    with pytest.raises(LedgerError, match="unknown"):
        parse_split("all-Z", 200, EVERYONE)
    with pytest.raises(LedgerError, match="more than zero"):
        parse_split("A:0;B:0", 200, EVERYONE)


# ---------- ledger loading ----------

def test_load_ledger_basic():
    csv_text = """date,description,paid_by,amount,split
2026-01-01,Pizza,A,900,all
2026-01-01,Taxi,B,300,A;B
"""
    ledger = load_ledger(csv_text)
    assert ledger.people == ["A", "B"]
    assert ledger.balances() == {"A": 90000 - 45000 - 15000, "B": 30000 - 45000 - 15000}


def test_people_who_only_appear_in_split_count_for_all():
    csv_text = "paid_by,amount,split\nA,100,B;C\nA,300,all\n"
    ledger = load_ledger(csv_text)
    assert set(ledger.people) == {"A", "B", "C"}
    assert ledger.balances() == {"A": 30000, "B": -15000, "C": -15000}


def test_extra_people_option():
    ledger = load_ledger("paid_by,amount,split\nA,300,all\n", people=["B", "C"])
    assert ledger.balances() == {"B": -10000, "C": -10000, "A": 20000}


def test_comments_blank_lines_and_missing_columns():
    ledger = load_ledger("# note\n\npaid_by,amount,split\n# skip\nA,10,A;B\n\n")
    assert len(ledger.expenses) == 1
    with pytest.raises(LedgerError, match="missing required"):
        load_ledger("who,amount\nA,10\n")
    with pytest.raises(LedgerError, match="empty"):
        load_ledger("")
    with pytest.raises(LedgerError, match="negative"):
        load_ledger("paid_by,amount,split\nA,-5,all\n")


def test_sample_file_balances_sum_to_zero():
    with open(SAMPLE, encoding="utf-8") as fh:
        ledger = load_ledger(fh)
    assert sum(ledger.balances().values()) == 0
    assert len(ledger.people) == 5


# ---------- settlement ----------

GREEDY_TRAP = {"A": 100, "B": -800, "C": 400, "D": 600, "E": -700, "F": 400}


def test_greedy_is_not_always_minimal_but_optimal_is():
    greedy = settle_greedy(GREEDY_TRAP)
    optimal = settle_optimal(GREEDY_TRAP)
    assert len(greedy) == 5
    assert len(optimal) == 4  # it splits into two zero-sum groups
    assert all(v == 0 for v in apply_transfers(GREEDY_TRAP, optimal).values())


def test_zero_sum_groups_partition():
    groups = zero_sum_groups(GREEDY_TRAP)
    assert len(groups) == 2
    assert sorted(p for g in groups for p in g) == sorted(GREEDY_TRAP)
    for g in groups:
        assert sum(GREEDY_TRAP[p] for p in g) == 0


def test_already_settled_and_unbalanced_input():
    assert settle({"A": 0, "B": 0}) == []
    with pytest.raises(ValueError):
        settle({"A": 5, "B": -4})


def _brute_force_min(values):
    """Minimum transfers = n - max zero-sum partition count, by brute force."""
    n = len(values)
    best = 0

    def rec(remaining, groups):
        nonlocal best
        if not remaining:
            best = max(best, groups)
            return
        first, rest = remaining[0], remaining[1:]
        for r in range(len(rest) + 1):
            for combo in itertools.combinations(rest, r):
                if values[first] + sum(values[i] for i in combo) == 0:
                    rec([i for i in rest if i not in combo], groups + 1)

    rec(list(range(n)), 0)
    return n - best


@pytest.mark.parametrize("seed", range(40))
def test_optimal_matches_brute_force_and_beats_greedy(seed):
    rng = random.Random(seed)
    n = rng.randint(2, 8)
    vals = [rng.choice([-1, 1]) * rng.randint(1, 12) * 100 for _ in range(n - 1)]
    vals.append(-sum(vals))
    balances = {f"P{i}": v for i, v in enumerate(vals)}
    nonzero = [v for v in vals if v]
    optimal = settle(balances, "optimal")
    greedy = settle(balances, "greedy")
    assert len(optimal) == _brute_force_min(nonzero)
    assert len(optimal) <= len(greedy) <= max(len(nonzero) - 1, 0)
    for transfers in (optimal, greedy):
        assert all(t.amount > 0 for t in transfers)
        assert all(v == 0 for v in apply_transfers(balances, transfers).values())


def test_auto_falls_back_to_greedy_for_large_groups():
    rng = random.Random(7)
    vals = [rng.randint(-5000, 5000) for _ in range(39)]
    vals.append(-sum(vals))
    balances = {f"P{i}": v for i, v in enumerate(vals)}
    transfers = settle(balances, "auto")
    assert all(v == 0 for v in apply_transfers(balances, transfers).values())


def test_naive_count_nets_out_mutual_debts():
    ledger = load_ledger("paid_by,amount,split\nA,100,B\nB,100,A\nC,90,A;B;C\n")
    # A<->B cancel exactly; A and B each owe C
    assert naive_transfer_count(ledger.expenses) == 2


# ---------- CLI end to end ----------

def test_cli_text_output(capsys):
    assert main([str(SAMPLE)]) == 0
    out = capsys.readouterr().out
    assert "Settle up in 4 transfer(s)" in out
    assert "Zoya -> Asha: ₹6,712.87" in out


def test_cli_json_output(capsys):
    assert main([str(SAMPLE), "--format", "json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert abs(sum(data["balances"].values())) < 1e-9
    assert len(data["transfers"]) == 4


def test_cli_markdown_and_errors(capsys, tmp_path):
    assert main([str(SAMPLE), "--format", "markdown", "--currency", "Rs "]) == 0
    assert "| Asha | Rs 11,297.12 |" in capsys.readouterr().out
    bad = tmp_path / "bad.csv"
    bad.write_text("paid_by,amount,split\nA,10,A=3;B=3\n", encoding="utf-8")
    assert main([str(bad)]) == 2
    assert "line 2" in capsys.readouterr().err
    assert main([str(tmp_path / "missing.csv")]) == 2


# ---------- browser entry point ----------

def test_web_run_returns_minor_units_and_errors():
    from billsplit.web import run

    data = json.loads(run(SAMPLE.read_text(encoding="utf-8")))
    assert data["entries"] == 10 and len(data["transfers"]) == 4
    assert sum(p["balance"] for p in data["people"]) == 0
    assert data["pairwise"] == 10 and data["greedy"] >= 4
    err = json.loads(run("paid_by,amount,split\nA,10,A=3;B=3\n"))
    assert "line 2" in err["error"]
