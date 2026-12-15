# Library Due-Date & Fine Tracker

**Live demo:** https://shishirashree.github.io/daily-builds/011-library-tracker/

A register for small school and community libraries: issue and take back books by member ID and
accession number, get due dates that skip closed days, charge overdue fines automatically, and
print overdue slips per class (or copy ready-to-send reminder messages). One SQLite file, no server,
no account; Python standard library only.

## The problem

Most school, college-department, housing-society and village libraries still run on a paper issue
register. It works until it doesn't:

- **Nobody knows what's overdue** without reading every page. Books quietly disappear for a term.
- **Fines are argued over.** Was it 12 days late or 10? Did the Sunday count? Was the 25th a holiday?
- **Chasing borrowers is slow.** The librarian copies names out by hand, class by class, so the
  class teacher can remind students.
- **Limits aren't enforced.** A student with three overdue books takes a fourth.

Library software exists, but it's usually heavyweight (Koha needs a server and an admin) or a paid
subscription. A one-person library needs something they can start in five minutes.

## How this solves it

`libtrack` keeps the register in a single SQLite file and applies your rules on every action:

- **Issue** checks the copy is on the shelf, the member is under their book limit, has nothing
  overdue and hasn't run up too much unpaid fine; then stamps a due date pushed past Sundays and
  holidays.
- **Return** works out the late days and fine (with grace days and a per-book cap) and adds it to the
  member's dues.
- **Reminders** groups every overdue book by class/department into printable slips, or one message
  per borrower with their phone number, ready to paste into WhatsApp/SMS.
- **Import** the paper register: type past loans into a CSV and they're replayed in date order, so
  fines from late returns are charged (and marked paid if your register says so).

## Features

- Member types with their own loan period, book limit, fine per day and renewals (student/staff by
  default; add `teacher`, `alumni`, anything).
- Due dates roll forward over closed weekdays and listed holidays.
- Fines: per calendar day or per *open* day, grace days, cap per book.
- Renewals (not for overdue books), lost books (charged price + fine so far, copy marked lost).
- Payments and waivers, with a per-member ledger; issuing blocked above a dues limit.
- Reports: overdue (flags books more than 60 days late as probably lost), due soon, on loan,
  member card, catalogue search, stats (most borrowed, never borrowed, fines collected/owed).
- CSV output for overdue lists; `--today` to back-fill or test any date.
- Every failed command is rolled back: an import with a bad line changes nothing.
- Browser version runs the same Python through Pyodide; the library is kept in your browser.

## Install and run

Needs Python 3.10+. No packages to install.

```bash
cd 011-library-tracker
# load the sample library (a made-up school) and see what's overdue
python3 -m libtrack --today 2026-12-15 policy name="Sunrise School Library" holidays=2026-12-25
for k in books members loans; do python3 -m libtrack --today 2026-12-15 import $k samples/$k.csv; done
python3 -m libtrack --today 2026-12-15 overdue
```

Daily use (drop `--today` to use the real date; `--db path.db` to pick the file, default `library.db`):

```bash
python3 -m libtrack issue S108 B020          # lend
python3 -m libtrack return B001              # take back, charge fine
python3 -m libtrack renew B006
python3 -m libtrack lost B007                # charge price + fine, mark copy lost
python3 -m libtrack pay S101 14              # or: pay S101 14 --waive --note "sibling's wedding"
python3 -m libtrack reminders                # printable slips per class
python3 -m libtrack reminders --format messages   # phone<TAB>message, one per borrower
python3 -m libtrack due-soon --days 3
python3 -m libtrack member S101
python3 -m libtrack find "ruskin bond"
python3 -m libtrack stats --since 2026-10-01
python3 -m libtrack policy student.loan_days=21 student.fine_per_day=2 fine_cap=50 grace_days=1
python3 -m libtrack add-member S110 "Nisha Verma" student --group 9-B --phone +91...
python3 -m libtrack add-book B021 "The Jungle Book" --author "Rudyard Kipling" --price 150
```

CSV formats for `import` (first row is the header; extra columns are ignored):

| kind | columns |
|------|---------|
| books | `acc,title,author,price` |
| members | `id,name,type,group,phone` |
| loans | `acc,member_id,issued,returned,fine_paid` (`returned` blank = still out; `fine_paid` = yes/no) |

Tests:

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q tests
```

## Example output (sample data, 15 Dec 2026)

```
$ python3 -m libtrack --today 2026-12-15 overdue
Overdue on 2026-12-15: 7
Acc   Title                               Member                   Group    Due         Status                   Fine
----  ----------------------------------  -----------------------  -------  ----------  -----------------------  -----
B007  Concepts of Physics Vol 1           Vivaan Gupta (S109)      10-A     2026-10-05  71d late  PROBABLY LOST  Rs 71
B001  Wings of Fire                       Aarav Sharma (S101)      8-A      2026-12-01  14d late                 Rs 14
B011  A Brief History of Time             Mrs. Lakshmi Rao (T201)  Science  2026-12-02  13d late
...
$ python3 -m libtrack --today 2026-12-15 issue S101 B020
error: Aarav Sharma already has 2 book(s); limit for student is 2
$ python3 -m libtrack --today 2026-12-15 reminders --format messages
+919800000101	Dear Aarav Sharma, 2 library books are overdue: "Wings of Fire" (due 01 Dec, 14 days late); "The Room on the Roof" (due 08 Dec, 7 days late). Fine so far: Rs 21. Please return them at the earliest. - Sunrise School Library
$ python3 -m libtrack --today 2026-12-15 lost B007
[B007] marked lost; charged Vivaan Gupta Rs 521 (unpaid Rs 521)
```

## Design notes

- `policy.py` is pure date/fine maths; `library.py` holds every desk rule and report; `store.py` has
  two interchangeable backends (SQLite for the CLI, an in-memory dict store for the browser). The
  tests run every rule against **both** backends, so the demo and the CLI can't drift apart.
- Each copy has its own accession number (that's how libraries label books), so two copies of a
  title are two rows. A partial unique index in SQLite makes double-issuing a copy impossible even
  if two terminals share the file.
- Fines are recorded when the book comes back (or is declared lost), not accrued daily; reports
  show "fine so far" for books still out. Dues are a ledger of + charges and − payments/waivers, so
  history is never overwritten.
- Changing the rules doesn't move due dates already stamped, just as a paper slip wouldn't change.
- Importing past loans skips the limit/overdue checks (that history already happened) but still
  refuses impossible data such as a copy issued twice at once.
- The browser stores the library in `localStorage`. Clearing site data erases it; the CLI with its
  SQLite file is the durable version.

## Limitations

- One copy per accession number; no reservations/holds queue yet.
- Money is in rupees with no currency setting (the maths is currency-agnostic).
- No barcode scanning beyond what a USB scanner types into the ID fields.
- Reminders are text to copy; nothing is sent automatically.

## Ideas to extend this

1. **Holds queue**: let a member reserve a book that's out, block renewals while someone is waiting,
   and show "keep aside for S104" at return.
2. **Barcode labels**: print accession numbers as Code 128 barcodes (pure-Python SVG) so a cheap
   USB scanner makes the desk two keystrokes.
3. **Term-end clearance**: a `clearance --group 10-A` report listing who must return books or pay
   dues before getting their report card or leaving certificate.
