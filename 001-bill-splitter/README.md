# 001 · Bill Splitter with Minimal Settle-Up

**▶ Live demo: https://shishirashree.github.io/daily-builds/001-bill-splitter/** (runs in your browser, nothing is uploaded)

Split shared expenses from a plain CSV and get the **fewest possible "X pays Y" transfers** to square everyone up.

## The problem

Trips, flatmates, office lunches and wedding shopping all end the same way: a long chat thread of "I paid for the cab", "you owe me for dinner", and a tangle of who-owes-whom. Settling it pair by pair means a dozen UPI transfers, people paying money that just gets passed on to someone else, and someone always getting the maths wrong. Apps like Splitwise solve this but need accounts for everyone, and the "simplify debts" button is a black box.

## How this solves it

1. You keep one CSV (works in Excel / Google Sheets) — one row per expense, with who paid and who it was for.
2. `billsplit` computes every person's **net balance** in exact paise (no floating-point drift).
3. It then finds the **provably minimum number of transfers**. The trick: if *n* people have non-zero balances and they can be split into *k* disjoint groups that each sum to zero, the minimum is exactly *n − k*. A bitmask dynamic programme finds the largest such *k*. For very large groups (19+ people with non-zero balances) it falls back to a fast greedy method.

## Features

- Flexible `split` column:
  | `split` value | Meaning |
  |---|---|
  | `all` | Equal split among everyone in the file |
  | `all-Kabir` / `all-Kabir;Zoya` | Everyone except the listed people |
  | `Asha;Ravi;Meera` | Equal split among those people |
  | `Asha:2;Ravi:1` | Split by shares (2:1 — e.g. one person had two plates) |
  | `Asha=200;Ravi=250` | Exact amounts (must add up to the row's total) |
- Repayments already made are just rows: *"Ravi gave Asha ₹2000 cash"* → `paid_by=Ravi, amount=2000, split=Asha`.
- Amounts like `1,234.50` or `₹999` are accepted; leftover paise from uneven splits are assigned deterministically, so totals always match to the paisa.
- Shows paid / fair share / balance per person, and how many transfers you saved versus settling pair by pair.
- Output as a terminal table, **Markdown** (paste into WhatsApp/Slack/GitHub) or **JSON**.
- Clear error messages with line numbers (e.g. "line 7: exact split adds up to 450.00 but the amount is 500.00").
- No dependencies beyond the Python 3.10+ standard library.
- **Web version** (`index.html`): paste or open a CSV, results update as you type, copy the payments as a chat message. It runs the exact same `billsplit` package via Pyodide, so the CLI and the web page can never disagree.

## Install & run

```bash
cd 001-bill-splitter
python3 -m billsplit samples/goa_trip.csv
```

Other options:

```bash
python3 -m billsplit samples/goa_trip.csv --format markdown      # paste into a group chat
python3 -m billsplit samples/goa_trip.csv --format json          # for scripts
python3 -m billsplit samples/goa_trip.csv --strategy greedy      # compare with the simple method
python3 -m billsplit expenses.csv --people "Neha;Arjun"          # members who paid nothing yet
python3 -m billsplit expenses.csv --currency '$'
cat expenses.csv | python3 -m billsplit -                        # read from stdin
```

Or open the web version locally (it runs the same Python package in the browser via [Pyodide](https://pyodide.org)):

```bash
python3 -m http.server 8000   # then visit http://localhost:8000/
```

Run the tests:

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q
```

## Input format

```csv
date,description,paid_by,amount,split
2026-11-01,Villa booking (3 nights),Asha,"18,000",all
2026-11-01,Dinner at shack,Meera,3275.50,all-Kabir
2026-11-02,Scooter rental,Kabir,2400,Kabir:1;Ravi:1;Asha:1;Meera:1
2026-11-03,Club entry,Ravi,6000,Ravi=1500;Kabir=1500;Zoya=1500;Asha=1500
2026-11-04,Cash to Asha,Ravi,2000,Asha
```

`paid_by`, `amount` and `split` are required; `date` and `description` are optional. Blank lines and lines starting with `#` are ignored. `samples/goa_trip.csv` is **made-up sample data**.

## Example output

```
$ python3 -m billsplit samples/goa_trip.csv
10 entries, total ₹42,095.50

Person          Paid         Share       Balance
------------------------------------------------
Asha      ₹22,500.00    ₹11,202.88    ₹11,297.12  gets back
Ravi       ₹9,450.00     ₹7,702.88     ₹1,747.12  gets back
Meera      ₹4,875.50     ₹7,702.87    -₹2,827.37  owes
Kabir      ₹3,380.00     ₹6,884.00    -₹3,504.00  owes
Zoya       ₹1,890.00     ₹8,602.87    -₹6,712.87  owes

Settle up in 4 transfer(s):
  Kabir -> Asha: ₹3,504.00
  Meera -> Asha: ₹1,080.25
  Meera -> Ravi: ₹1,747.12
  Zoya -> Asha: ₹6,712.87
  (settling pair-by-pair would take 10 transfers)
```

## Design notes

- **Money as integers.** Everything is converted to paise with `Decimal` and kept as `int`. Uneven splits use the *largest remainder* method, so ₹100 split three ways is 33.34 / 33.33 / 33.33 and never 99.99.
- **Why greedy isn't enough.** "Biggest debtor pays biggest creditor" is what most tools do. It always needs at most *n − 1* transfers but can miss shortcuts. Example from the tests: balances `A +1, B −8, C +4, D +6, E −7, F +4` — greedy needs 5 transfers, but `{B, C, F}` and `{A, D, E}` each sum to zero, so 4 is enough. The exact solver finds this.
- **Exact solver.** `dp[mask]` = the most zero-sum groups you can carve out of the people in `mask`. It is O(2ⁿ·n): ~0.05 s for 16 people, ~0.2 s for 18, ~1 s for 20 on a laptop. `auto` uses it up to 18 people with non-zero balances. Its answers are checked against a brute-force solver in the tests.
- **Safety check.** After computing transfers the CLI re-applies them and asserts every balance reaches exactly zero.

## Limitations

- Single currency per file (no FX conversion).
- Minimises the *number* of transfers, not who pays whom — it may ask someone to pay a person they never shared an expense with (that's what makes it short). Use `--strategy greedy` if you prefer the classic approach.
- No persistent storage or multi-user editing — the CSV is the source of truth (a shared Google Sheet exported as CSV works well).

## Ideas to extend this

1. **Multi-currency trips:** add a `currency` column and a rates table, converting everything to a home currency before settling.
2. **UPI deep links:** print `upi://pay?pa=...&am=...` links (or QR codes) per transfer from a `people.csv` of UPI IDs, so each payment is one tap.
3. **Secondary objective:** among all minimum-count solutions, pick the one that minimises total money moved or prefers pairs who already know each other — a good exercise in extending the DP.
