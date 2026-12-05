"""Turn net balances into a short list of "X pays Y" transfers.

Two strategies:

* ``greedy``  – repeatedly match the biggest debtor with the biggest creditor.
  Always produces at most n-1 transfers, runs instantly for any group size,
  but is not always minimal.
* ``optimal`` – the provably minimum number of transfers. The minimum equals
  ``n - k`` where n is the number of people with a non-zero balance and k is
  the largest number of disjoint groups whose balances each sum to zero
  (each such group can settle internally with size-1 transfers). We find k
  with a bitmask dynamic programme, O(2^n * n), well under a second up to ~20 people.

``auto`` uses optimal when the group is small enough, greedy otherwise.
"""

from __future__ import annotations

from dataclasses import dataclass

OPTIMAL_LIMIT = 18


@dataclass(frozen=True)
class Transfer:
    debtor: str
    creditor: str
    amount: int  # minor units


def _nonzero(balances: dict[str, int]) -> list[tuple[str, int]]:
    if sum(balances.values()) != 0:
        raise ValueError(f"balances do not sum to zero (off by {sum(balances.values())})")
    return [(p, b) for p, b in balances.items() if b != 0]


def settle_greedy(balances: dict[str, int]) -> list[Transfer]:
    """Largest debtor pays largest creditor until everyone is square."""
    people = _nonzero(balances)
    creditors = sorted(((b, p) for p, b in people if b > 0), key=lambda x: (-x[0], x[1]))
    debtors = sorted(((-b, p) for p, b in people if b < 0), key=lambda x: (-x[0], x[1]))
    transfers: list[Transfer] = []
    while creditors and debtors:
        c_amt, c = creditors[0]
        d_amt, d = debtors[0]
        pay = min(c_amt, d_amt)
        transfers.append(Transfer(d, c, pay))
        creditors[0] = (c_amt - pay, c)
        debtors[0] = (d_amt - pay, d)
        creditors = sorted((x for x in creditors if x[0] > 0), key=lambda x: (-x[0], x[1]))
        debtors = sorted((x for x in debtors if x[0] > 0), key=lambda x: (-x[0], x[1]))
    return transfers


def zero_sum_groups(balances: dict[str, int]) -> list[list[str]]:
    """Partition non-zero balances into the MAXIMUM number of zero-sum groups."""
    people = _nonzero(balances)
    n = len(people)
    if n == 0:
        return []
    if n > 24:
        raise ValueError(f"{n} people is too many for the exact solver; use greedy")
    values = [b for _, b in people]
    full = (1 << n) - 1

    subset_sum = [0] * (full + 1)
    for mask in range(1, full + 1):
        low = mask & -mask
        subset_sum[mask] = subset_sum[mask ^ low] + values[low.bit_length() - 1]

    # dp[mask] = max number of zero-sum "closures" along any ordering of mask's elements
    dp = [0] * (full + 1)
    for mask in range(1, full + 1):
        best = 0
        m = mask
        while m:
            low = m & -m
            v = dp[mask ^ low]
            if v > best:
                best = v
            m ^= low
        dp[mask] = best + (1 if subset_sum[mask] == 0 else 0)

    # Walk back from the full set; the elements removed between two
    # consecutive zero-sum masks form one zero-sum group.
    groups: list[list[str]] = []
    mask, current = full, []
    while mask:
        z = 1 if subset_sum[mask] == 0 else 0
        if z and current:
            groups.append(current)
            current = []
        target = dp[mask] - z
        m = mask
        while m:
            low = m & -m
            if dp[mask ^ low] == target:
                current.append(people[low.bit_length() - 1][0])
                mask ^= low
                break
            m ^= low
    if current:
        groups.append(current)
    return groups


def settle_optimal(balances: dict[str, int]) -> list[Transfer]:
    transfers: list[Transfer] = []
    for group in zero_sum_groups(balances):
        transfers.extend(settle_greedy({p: balances[p] for p in group}))
    return transfers


def settle(balances: dict[str, int], strategy: str = "auto") -> list[Transfer]:
    nonzero = sum(1 for b in balances.values() if b)
    if strategy == "auto":
        strategy = "optimal" if nonzero <= OPTIMAL_LIMIT else "greedy"
    if strategy == "optimal":
        result = settle_optimal(balances)
    elif strategy == "greedy":
        result = settle_greedy(balances)
    else:
        raise ValueError(f"unknown strategy {strategy!r}")
    return sorted(result, key=lambda t: (t.debtor, t.creditor))


def naive_transfer_count(expenses) -> int:
    """Transfers needed without simplification: each pair of people nets out
    what they owe each other, then pays the difference directly."""
    net: dict[tuple[str, str], int] = {}
    for e in expenses:
        for person, owed in e.shares.items():
            if person == e.paid_by or not owed:
                continue
            a, b = sorted((person, e.paid_by))
            sign = 1 if person == a else -1  # positive: a owes b
            net[(a, b)] = net.get((a, b), 0) + sign * owed
    return sum(1 for v in net.values() if v)


def apply_transfers(balances: dict[str, int], transfers: list[Transfer]) -> dict[str, int]:
    out = dict(balances)
    for t in transfers:
        out[t.debtor] += t.amount
        out[t.creditor] -= t.amount
    return out
