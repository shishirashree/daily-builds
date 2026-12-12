# Offline Expense Tracker

**Live demo:** https://shishirashree.github.io/daily-builds/008-offline-expense-tracker/

A private expense tracker you can install on your phone. No account, no server, no internet after the first visit: every entry lives in your browser's on-device storage, and you can export it as CSV or a backup file whenever you like.

## The problem

Most people who try to track spending give up within a couple of weeks. The usual reasons:

- **Sign-up walls and data worries.** Popular apps want an account, phone number or bank login before you can log a ₹20 chai, and some read your SMS. Many people (students, parents, anyone careful with money data) don't want that.
- **Too slow to log.** Picking a category from a dropdown, then a date picker, then a payment-method picker, for every auto ride, means people stop doing it.
- **No signal until it's too late.** A pie chart at the end of the month tells you that you overspent. It doesn't tell you on the 12th that you're on course to.
- **Data stuck inside the app.** Getting your own entries into a spreadsheet is often a paid feature.
- **Needs a connection.** In a metro tunnel, on a train or with no data pack left, web-based trackers don't open.

## How this solves it

1. **Type it like a note.** `250 chai upi`, `uber 180 yesterday`, `₹1,200 groceries 3 dec`, `+45k salary`. The quick-entry parser pulls out the amount, date, payment method and a category, and shows what it understood before you press Enter.
2. **It learns your words.** If you file "Sharma uncle" under Gifts & family once, the next "Sharma uncle" goes there automatically, ahead of the built-in keywords.
3. **Spending pace, not just totals.** The main chart is your month's running total against your budget, with a dashed projection to month end. Rent and bills are treated as fixed costs and are not projected forward, so a rent payment on the 1st doesn't make the whole month look like a disaster.
4. **Budgets that warn early.** Set a monthly limit overall and per category. You get "over by ₹X" and "at this pace you'll overshoot by ₹Y" warnings, plus how much you can spend per remaining day and still land on budget.
5. **Your data, in your files.** Export a month or everything as CSV (opens in Excel / Google Sheets), download a JSON backup, and import either back. CSV import also reads typical bank statement exports (separate Withdrawal/Deposit columns, day-first dates like `03/12/2026`), skips rows it can't read with a row-numbered message, and doesn't double-add entries when you import the same file twice.
6. **Works offline and installs like an app.** A service worker caches the app; data is in IndexedDB (falling back to localStorage). Chrome/Edge/Android show an "Install app" button; on iPhone use Share → Add to Home Screen.

## Features

- Quick entry with live preview: amounts with `₹`, `rs`, commas, decimals, `1.5k`, `12,000/-`; dates `today`, `yesterday`, weekdays (`mon` = last Monday), `3 dec`, `dec 3rd`, `3/12`, `15/1/2027`; methods `cash`, `upi`/`gpay`/`phonepe`/`paytm`, `card`, `neft`.
- When a note has several numbers, a currency-marked one wins, otherwise the largest (`2 coffees 180` → ₹180, note "2 coffees").
- 15 categories with India-aware keywords (Swiggy, Zepto, Rapido, Jio, BESCOM, xerox…), incl. 3 income categories; `+` forces income.
- Edit any entry (tap it), delete with Undo.
- Month navigation with comparison to last month per category.
- Budgets per category and overall, saved on device; currency switch (INR, USD, EUR, GBP, AED, SGD).
- CSV export with proper quoting and spreadsheet formula-injection protection (a note like `=HYPERLINK(...)` stays text).
- Backup/restore as JSON with validation; "Erase all data" needs a second tap.
- Opens with clearly labelled sample entries so you can see what it does; your first entry clears them. Nothing is saved while in sample mode.

## Run it

Use the live demo, or locally:

```bash
cd 008-offline-expense-tracker
npm start          # serves on http://localhost:8080 (no dependencies to install)
npm test           # 28 tests with node:test
```

Needs Node 18+. Opening `index.html` straight from disk won't work: ES modules and service workers need `http://localhost` or `https`.

## Example

Typing `450 swiggy via gpay yesterday` previews:

```
Expense ₹450 · Food & dining (from "swiggy") · 2026-12-11 · UPI
```

Importing `samples/bank-statement-sample.csv` (a made-up bank export) gives:

```
Imported 5 entries. Skipped 1 row(s): Row 7: can't read date "07-xx-2026".
```

with the salary credit filed as Salary income, `UPI-SWIGGY-ORDER` as Food, `UPI-UBER INDIA` as Transport and `AMAZON REFUND` as a refund (credits are only matched against income categories, so it isn't mistaken for Amazon shopping). Importing it again adds nothing: `Imported 0 entries, 5 already present.`

Exported CSV:

```
Date,Type,Amount,Category,Note,Method
2026-12-01,Income,42000.00,Salary,NEFT SALARY ACME TECH,
2026-12-02,Expense,345.00,Food & dining,UPI-SWIGGY-ORDER,
```

## Project layout

```
index.html            page and styles
app.js                UI wiring only (render, events, storage calls)
sw.js                 service worker: app-shell cache, offline navigation
manifest.webmanifest  install metadata; icons/ holds the app icons
src/parse.js          quick-entry parser
src/categories.js     categories, keyword guesser, learning from corrections
src/summary.js        month totals, budget status, pace projection
src/csv.js            CSV export/import, merge without duplicates, backup format
src/money.js          integer money parsing/formatting
src/dates.js          calendar-date helpers and flexible date parsing
src/store.js          IndexedDB → localStorage → memory fallback
src/sample.js         the labelled sample month
tools/serve.js        zero-dependency static server for local use
test/                 node:test suites for every src/ module except store/sample
```

## Design notes and limitations

- **Money is integer paise/cents** everywhere, so totals never pick up floating-point errors.
- **Dates are local calendar strings** (`YYYY-MM-DD`), never timestamps, so an 11:30 pm entry stays on the right day.
- **The same modules run in Node and the browser**; the tests exercise exactly the code the page uses.
- **Pace projection is linear** for variable spending. It can't know about a planned big purchase; it's a nudge, not a forecast. Fixed categories (rent, bills) aren't projected.
- **Browser storage can be cleared.** If you clear site data or uninstall the browser, entries go with it. The app asks the browser for persistent storage, and the "Your data" panel reminds you to download backups. There is no sync between devices by design; move data with a backup file.
- Day-first date parsing (`03/12` = 3 December) suits India/UK/Europe; US-style month-first CSVs will be misread.
- Category keywords are English/Hinglish-centric and the list is fixed in code; your corrections add to it per device.

## Ideas to extend this

1. **Recurring entries**: mark rent, SIPs or subscriptions as monthly and have them pre-filled (and counted as fixed in the projection) each month.
2. **Split with friends**: tag an entry with names and export a CSV straight into the Day 001 bill splitter.
3. **Encrypted sync without a server**: encrypt the backup with a passphrase (Web Crypto AES-GCM) so it can be safely kept in any cloud folder.
