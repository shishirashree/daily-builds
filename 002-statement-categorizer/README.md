# 002 · Bank/UPI Statement Categorizer (`spendsort`)

**▶ Live demo: https://shishirashree.github.io/daily-builds/002-statement-categorizer/** (runs in your browser, nothing is uploaded)

Turn a bank statement CSV full of lines like `UPI-ZOMATO LTD-zomato@hdfcbank-HDFC0MERUPI-412345678901-PAYMENT FROM PHONE` into a monthly answer to *"where did my money go?"*, using categorisation rules you can read and edit.

## The problem

Since UPI, a typical Indian salaried person's statement has 100+ transactions a month, most of them ₹80 to ₹800, and every narration is a cryptic string of reference numbers, IFSC codes and UPI IDs. Nobody reads it, so nobody knows how much really goes on food delivery, quick-commerce groceries or cabs until the month is already over.

The existing options all have a catch: bank apps' "spend analysis" is a black box you can't correct, budgeting apps want your SMS inbox or net-banking login, and spreadsheets mean hand-tagging hundreds of rows every month.

## How this solves it

1. **Reads the CSV your bank already gives you.** It finds the header row under the account preamble, works out which columns are date / narration / debit / credit (or a single amount with Dr/Cr), handles `dd/mm/yy`, `12-Oct-2026`, `1,23,456.00`, and skips footer rows like "Closing balance".
2. **Decodes narrations.** UPI, card (POS), NEFT, IMPS, ATM and auto-debit (ACH/NACH) formats from HDFC, SBI, ICICI-style statements are parsed into a readable **payee** (`Zomato Ltd`), **UPI ID** (`zomato@hdfcbank`) and **channel** (`UPI`).
3. **Categorises with plain-text rules.** ~150 built-in rules cover common Indian merchants (Swiggy, Blinkit, BESCOM, Zerodha, IRCTC…). Your own rules file is checked first, so you can fix anything. Every transaction records *which rule* matched it.
4. **Summarises each month** — spending per category with a bar chart, money in, net — and lists the **biggest payees no rule caught, with a ready-to-paste rule line** for each, so the uncategorised pile shrinks every month.

## Features

- Statement layouts: separate debit/credit columns, single signed amount, amount + `Dr/Cr` column, `500.00 Dr` suffixes, `(500)` negatives; comma, semicolon, tab or pipe separated; UTF-8 / BOM / Windows-1252.
- Rule language, one line per category:

  ```text
  # Category: term, term, term       (first matching rule wins)
  Food & dining: swiggy, zomato, re:\bdomino'?s\b
  Rent & housing (out): payee=Priya Nair, payee=Rahul Sharma & amount>=10000
  Groceries: payee=Ramesh Kumar, vpa=@paytm & amount<200
  Cash: channel=ATM
  Salary (in): salary
  Own accounts (skip): vpa=me.saver@okhdfcbank
  ```

  | Term | Matches |
  |---|---|
  | `swiggy` | whole word in narration, payee or UPI ID (case-insensitive; `ola` doesn't match `cola`) |
  | `re:<regex>` | regular expression on the same text |
  | `payee=Name` | exact extracted payee |
  | `vpa=id@bank` / `vpa=@paytm` | exact UPI ID / any UPI ID ending with that |
  | `channel=UPI` | `UPI CARD ATM NEFT IMPS RTGS AUTODEBIT CHEQUE INTEREST OTHER` |
  | `amount>=10000` | absolute amount in rupees (`> >= < <= =`) |
  | `a & b` | both conditions |

  Flags after the category name: `(in)` only credits, `(out)` only debits, `(skip)` excluded from totals (transfers between your own accounts, so they don't look like spending).
- **Refunds net out**: a Flipkart refund credited back reduces *Shopping*, not "income". A friend paying you back for a dinner you covered reduces *Friends & splits* (it can go negative if they paid you more than you paid them that month).
- Output: terminal summary with bar charts, `--format markdown`, `--format json`, or `--format csv` (every transaction with payee, category and the rule that matched — open it in Excel/Sheets).
- `--explain` shows every transaction with its matching rule; `--month 2026-10` filters; `--init-rules` writes the built-in rules out as an editable file.
- Clear errors with line numbers ("line 14: not an amount: 'abc'", "rules line 3: bad regular expression…").
- Python 3.10+ standard library only.
- **Web version** (`index.html`): paste or open a CSV, edit rules and see results update, click a category to filter the ledger, type a category name next to a suggested payee to add the rule, copy/download the categorised CSV. It runs this exact `spendsort` package in the browser via Pyodide.

## Install & run

```bash
cd 002-statement-categorizer
python3 -m spendsort samples/hdfc_style_sample.csv -r samples/my_rules.txt
```

More:

```bash
python3 -m spendsort my_statement.csv                       # built-in rules only
python3 -m spendsort my_statement.csv -m 2026-10 --explain  # one month, show why each row got its category
python3 -m spendsort my_statement.csv -f csv -o categorized.csv
python3 -m spendsort my_statement.csv -f markdown           # paste into notes / GitHub
python3 -m spendsort --init-rules my_rules.txt              # start your own full rule set
python3 -m spendsort my_statement.csv -r my_rules.txt --no-defaults
```

Run the tests:

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q
```

Web version locally: `python3 -m http.server 8000` in the repo root, then open http://localhost:8000/002-statement-categorizer/.

**Getting your statement:** in net banking, download the account statement as **CSV** (or Excel, then *Save as CSV*). Both files in `samples/` are **made-up sample data** in HDFC-style and SBI-style layouts.

## Example output

```
$ python3 -m spendsort samples/sbi_style_sample.csv
9 transactions, 01 Nov 2026 to 28 Nov 2026

== November 2026 ==
Spent ₹19,318.00   Received ₹54,000.00   Net +₹34,682.00
  Rent & housing       ₹12,500.00   64.7%  ████████████████████████
  Cash withdrawal       ₹3,000.00   15.5%  █████▊
  Transport             ₹1,265.00    6.5%  ██▍
  Groceries             ₹1,148.00    5.9%  ██▎
  Uncategorized           ₹850.00    4.4%  █▋
  Food & dining           ₹436.00    2.3%  ▉
  Subscriptions           ₹119.00    0.6%  ▎
  money in:
    Salary: ₹52,000.00
    Other money in: ₹2,000.00

Top payees (money out):
  Rahul Sharma                         ₹12,500.00  x1
  ATM withdrawal                        ₹3,000.00  x1
  ...

1 spending transaction(s) matched no rule (₹850.00). Add lines like these to your rules file:
  Category name here: payee=Meena Tailors          # 1x, ₹850.00
```

## Design notes

- **Money is integer paise** (parsed with `Decimal`), so totals never drift. A test replays the sample's *Closing Balance* column row by row against the parsed amounts.
- **Header detection, not bank presets.** Instead of one parser per bank, column names are normalised (`Withdrawal Amt.` → `withdrawal amt`) and matched against alias lists, scanning the first 60 lines for a row that has a date, a narration and amount columns. New banks usually just work; when they don't, it's one alias to add.
- **Narration parsing** splits on `/ - * |`, drops reference numbers, masked card numbers, IFSC codes, bank short codes and filler words ("PAYMENT FROM PHONE"), and takes the first meaningful token as the payee, falling back to the UPI ID.
- **Rules are data, first match wins, yours before built-in.** That keeps behaviour predictable, and `--explain` / the `matched_rule` CSV column always tells you *why*. Plain terms match whole words only, which avoids the classic `ola` ⊂ `granola` mistakes.
- **Dates are day-first** (Indian convention): `05/10/26` is 5 October.
- The web page embeds the sample's precomputed result so it shows instantly while Pyodide loads; a test checks that embedded result against the real engine.

## Limitations

- CSV only: `.xls`/`.xlsx` and PDF statements need converting first (PDF table extraction is unreliable enough to deserve its own tool).
- One account per run; you can't yet merge a savings account and a credit-card statement and de-duplicate the card-bill payment (mark it `(skip)` meanwhile).
- Built-in rules are India-focused; elsewhere use `--no-defaults` with your own file.
- Payee extraction is heuristic: an unusual narration format may give an odd payee name, but the rule can still match on the full narration text.

## Ideas to extend this

1. **Budgets and alerts:** add `Food & dining <= 6000` lines and flag categories that crossed their monthly budget, or are trending to.
2. **Recurring-payment detector:** find payees with similar amounts at ~30-day intervals (subscriptions, SIPs, EMIs) and list forgotten ones, with the next expected date.
3. **Learn rules from your corrections:** when you recategorise a few rows in the CSV export, generate the minimal set of `payee=` / `vpa=` rules that reproduces your choices (a nice small classification problem).
