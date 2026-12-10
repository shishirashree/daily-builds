# 006 · Medicine Reminder Calendar Generator

**▶ Live demo: https://shishirashree.github.io/daily-builds/006-medicine-calendar/** (runs in your browser, nothing is uploaded)

Type a prescription the way the doctor wrote it (`1-0-1`, `BD`, `SOS`, tapering doses, weekly vitamin D) and get:

- an **`.ics` calendar file** with a phone reminder for every dose (Google Calendar, Apple Calendar, Outlook),
- a **printable day-by-day checklist** to stick on the fridge,
- the **date to buy more** before each strip runs out, and how many more tablets the course needs.

## The problem

After a hospital visit, an elderly parent often comes home with six or seven medicines: two antibiotics for a few days, a steroid that tapers from 2 tablets to ½, a stomach protector *before* breakfast, a weekly vitamin D sachet and blood-pressure tablets that never stop. Families track this on paper or from memory. Doses get missed or doubled, the taper is done wrong, the Sunday sachet is forgotten, and the BP tablets run out on a holiday. Reminder apps exist, but each medicine has to be entered by hand through many screens, they need an account, and most do not understand `1-0-1` or "then 1-0-0 for 5 days".

## How this solves it

1. Write one line per medicine in a plain text file, in the same shorthand as the prescription.
2. `medcal` parses it **strictly**: anything it does not understand is an error with a line number, never a guess (for medicines a wrong guess is worse than refusing).
3. It expands every dose to an exact date and time, then writes a standard iCalendar file. By default it makes **one reminder per moment of the day** listing everything due then ("08:00: Metformin, Amlodipine, Prednisolone ×2"), split into new date ranges whenever the set changes (a course ends, a taper step starts). Import it once and the phone rings for every dose.
4. If you give a stock count it finds the exact dose the stock cannot cover and adds an all-day **"Refill …" event** a few days before.

## Features

- Indian prescription shorthand: `1-0-1` (morning-afternoon-night), 4-part `1-1-1-1` (adds evening), `½`, `1/2`, `1½`, `OD`, `BD`, `TDS`, `QID`, `HS`, `SOS`/`PRN`, `once a day`, `3 times a day`
- `every 6 hours` (optionally `starting 06:00`, crossing midnight correctly), exact times `at 07:30, 9pm`
- `alternate days`, `every 3 days`, `weekly on sunday`, `on mon and thu`
- Tapering: `2-0-0 for 5 days then 1-0-0 for 5 days then 1/2-0-0 for 5 days`
- Durations `5 days`, `x5d`, `2 weeks`, `1 month`, `until 2027-01-31`, `ongoing`; per-medicine `from 2026-12-20`
- `before food` / `empty stomach` move that reminder 30 min earlier (configurable); `after food`, `with milk` are shown on the reminder
- Amounts in tabs, caps, ml, drops, puffs, units, sachets, tsp
- Stock tracking: run-out dose, refill date, shortfall for the course, monthly need for ongoing medicines
- Settings: patient name, start date, slot times, alarm offsets (`alarms: 0, 10`), refill warning days
- Stable event UIDs: re-importing an edited plan updates unchanged reminders instead of duplicating them (in apps that honour UIDs)
- Output: summary, text or Markdown checklist, JSON, `.ics` (combined or one-event-per-medicine mode)
- Pure Python standard library; the browser page runs the same package via Pyodide

## Install & run

Needs Python 3.9+. No dependencies.

```bash
cd 006-medicine-calendar
python3 -m medcal samples/amma.txt -o amma.ics
```

Then import `amma.ics`: Google Calendar → Settings → Import & export → Import (tip: create a separate "Medicines" calendar first so you can remove it in one click), or open it on an iPhone/Mac/Outlook.

More options:

```bash
python3 -m medcal samples/amma.txt --chart 7               # printable 7-day checklist
python3 -m medcal samples/amma.txt --chart 7 --markdown    # same, as Markdown checkboxes
python3 -m medcal samples/amma.txt --separate -o amma.ics  # one reminder per medicine
python3 -m medcal samples/amma.txt --start 2027-01-05      # override the start date
python3 -m medcal samples/amma.txt --json                  # summary for scripts
cat rx.txt | python3 -m medcal - -o rx.ics                 # read from stdin
```

Web version locally (same Python code in the browser via [Pyodide](https://pyodide.org)), from the repo root:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000/006-medicine-calendar/
```

Tests:

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q
```

## Input format

```text
# SAMPLE prescription (made up)
patient: Amma
start: 2026-12-11          # or 'today' (the default)
night: 21:30               # slot times: morning 08:00, afternoon 14:00, evening 18:00, night 21:00, bedtime 22:00
alarms: 0, 10              # remind at the dose time and 10 minutes before
refill: 3                  # refill reminder this many days before stock runs out

Metformin 500mg      | 1-0-1 | after food  | 30 days | stock 20
Amlodipine 5mg       | 1-0-0 | ongoing     | stock 24
Pantoprazole 40mg    | OD    | before food | 14 days
Prednisolone 10mg    | 2-0-0 for 5 days then 1-0-0 for 5 days then 1/2-0-0 for 4 days | after food
Azithromycin 500mg   | once daily | 3 days | note: finish the full course
Vitamin D3 60000 IU  | 1 sachet | weekly on sunday | 8 weeks | with milk
Cough syrup          | 10 ml | TDS | 5 days
Paracetamol 650mg    | SOS | max 3 a day, 6 hours apart
```

The first field is the name (never parsed, so strengths like `500mg` or `60000 IU` are safe). The other fields can come in any order. Other settings: `times: morning=7am, night=22:15`, `before food: 45`, `alarms: none`, `horizon: 120` (days ongoing medicines are planned for), `event length: 15`.

## Example output

```text
$ python3 -m medcal samples/amma.txt --chart 1
Medicine plan for Amma, starting Fri 11 Dec 2026
================================================

• Metformin 500mg
    1-0-1, after food
    Fri 11 Dec → Sat 09 Jan: 60 doses, 60 tabs in all
    stock 20 tabs: runs out at the 08:00 dose on Mon 21 Dec; refill by Fri 18 Dec (buy 40 tabs more)
• Amlodipine 5mg
    1-0-0
    from Fri 11 Dec, ongoing; about 30 tabs per 30 days
    stock 24 tabs: runs out at the 08:00 dose on Mon 04 Jan; refill by Fri 01 Jan
• Prednisolone 10mg
    2-0-0 → 1-0-0 → 1/2-0-0, after food
    Fri 11 Dec → Thu 24 Dec: 14 doses, 17 tabs in all
...
Fri 11 Dec 2026
  [ ] 07:30  Pantoprazole 40mg 1 tab (before food)
  [ ] 08:00  Metformin 500mg 1 tab (after food), Amlodipine 5mg 1 tab, Prednisolone 10mg 2 tabs (after food), Azithromycin 500mg 1 tab, Cough syrup 10 ml
  [ ] 14:00  Cough syrup 10 ml
  [ ] 21:30  Metformin 500mg 1 tab (after food), Cough syrup 10 ml
```

The sample becomes 13 calendar events (149 dose reminders over the planning window). A mistake is reported precisely:

```text
$ printf 'Metformin | 1-0-1\n' | python3 -m medcal -
medcal: line 1: how long? add e.g. '5 days', '8 weeks', 'until 2027-01-31' or 'ongoing'
```

## Design notes

- **Strict parser.** Each field is matched by small regexes (stock, start date, food, amount, SOS, duration, interval, weekdays, pattern, frequency word, clock times) and removed; any leftover word is an error. Two timings for one medicine (`1-0-1 | BD`) is an error, not a silent pick.
- **Exact quantities.** Doses are `Fraction`s, so `½ + ½ + ½` tablets total exactly 1½.
- **Floating local times.** Events have no time zone: an 08:00 dose rings at 08:00 local time, even when travelling, which is what a medicine schedule needs.
- **Combined events.** Daily doses are grouped by time of day; consecutive days with the identical set of (medicine, step, amount) become one `RRULE:FREQ=DAILY;UNTIL=…`. Alternate-day and weekly medicines keep their own events (`INTERVAL=2`, `BYDAY=SU`). Ongoing medicines end in an open-ended rule.
- **The calendar is tested against the plan.** The tests expand every event's RRULE independently and check it reproduces exactly the planned dose times, for the sample and several mixed schedules. The sample was also cross-checked with the `icalendar` + `recurring_ical_events` libraries.
- RFC 5545 details: CRLF line endings, 75-octet line folding that never splits a UTF-8 character, escaped `, ; \` and newlines, `DTSTAMP`, deterministic `UID`s.

## Limitations

- It is a reminder tool, not medical advice; it does not know drugs, doses or interactions. Check every line against the prescription.
- Calendar apps differ: Google Calendar ignores alarms in imported files and uses your default notifications, so set a default notification on the calendar you import into. Apple Calendar and Outlook use the alarms.
- `every N hours` must divide 24 (so doses land on the same clock times every day); for other intervals list the times.
- No tracking of taken/missed doses; the calendar reminds, the printed checklist records.
- Combined mode can produce two reminders at the same minute when a weekly/alternate-day medicine coincides with daily ones.

## Ideas to extend this

1. **Photo of a prescription → text**: run OCR (Tesseract.js in the browser) and pre-fill the editor, keeping the strict parser as the safety net.
2. **Dose log**: a tiny PWA where tapping a reminder marks it taken, with a weekly adherence report for the doctor.
3. **Hindi / regional language reminders**: translate the reminder text and food instructions so the patient, not just the caregiver, can read them.
