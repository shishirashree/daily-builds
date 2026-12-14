# Meter Reading Tracker

**Live demo:** https://shishirashree.github.io/daily-builds/010-meter-tracker/

Log your electricity, water or gas meter readings every day or two. The tracker turns them into usage per day, compares each stretch with your own normal, and warns you about spikes, sustained rises and leaks while they are still small. It also tells you mid-cycle which tariff slab this bill is heading for, and how much you'd have to cut back to stay under it.

## The problem

Households usually find out about a problem when the bill arrives, a month or two too late:

- **Leaks are silent.** A running toilet flush or an overflowing overhead tank can waste 200–400 litres a day. Nobody hears it; the water bill (or the tanker bill) just goes up.
- **Faulty appliances are silent too.** A geyser with a stuck thermostat or a pump that doesn't cut off can add 5+ units a day for weeks.
- **Slab tariffs punish the last few units.** Most Indian electricity and water boards bill in slabs; crossing 200 units can move the excess to a much higher rate, and on some tariffs re-price *every* unit. You only learn which slab you landed in on bill day.
- **Readings are easy to mistype.** One wrong digit in a notebook or spreadsheet makes a month's numbers nonsense, and dials roll over from 99999 to 00000.

## How this solves it

1. **Readings in, usage out.** Each reading's usage is spread evenly over the days since the previous one, so you see a per-day chart even if you read the meter every few days.
2. **Your own normal.** Every stretch is compared with the median daily use of the 4 weeks before it. A one-off spike (50%+ above normal and more than a minimum amount) gets a "spike" alert; the latest readings *all* staying 30%+ above normal for 3+ days becomes one "stayed high" alert with the extra units so far and the usual causes (leak vs appliance).
3. **No-use leak check.** The classic plumber's test: turn everything off, read the meter, read it again hours later. Tick "No-use check" on the second reading and any movement is reported as a leak with its rate in litres/day.
4. **Typos and rollovers handled.** Meters only count up. When digit count is known, 99990 → 00005 is unwrapped as a rollover. Otherwise the tracker keeps the longest non-decreasing run of readings (the fewest readings that must be wrong) and flags the rest as suspected typos, leaving them out of the figures. A "New meter" tick starts a fresh series after a replacement.
5. **Slab forecast.** Enter your board's slabs (`100 3.50`, `200 4.95`, `* 7.10`), fixed charge, cycle start day and cycle length. The tracker projects the cycle at your last 14 days' pace, estimates the bill, tells you on which day you'll cross each slab, and the daily budget that keeps you under the highest one you can still avoid, with the money that saves. Telescopic and "all units at the reached slab" billing are both supported.

## Features

- Several meters (electricity in kWh, water in kL shown as litres/day, gas in SCM), each with its own tariff and cycle (monthly or every 2 months, any start day 1–28).
- Odometer-style display of the last reading, 60-day usage chart with the "normal" line and high days in red, slab bar with used and projected markers.
- Optional reading times; a blank time on today's date is stamped "now", so morning/night readings split days correctly.
- CSV export/import (`meter,date,time,value,flags,note`), `DD/MM/YYYY` accepted, bad rows reported by line number, duplicates skipped on re-import.
- Data stays in your browser (localStorage); no account, no server.
- Same modules power a Node CLI that prints the report and exits 1 when there is a leak/sustained-rise alert (handy in a cron job on a home server).

## Run it

Web app (no build step, no dependencies):

```bash
cd 010-meter-tracker
npm start            # http://localhost:8080
```

CLI on the sample data, and tests (Node 18+):

```bash
npm run demo         # node cli.js samples/readings.csv --meters samples/meters.json --today 2026-12-14
npm test             # node --test test/*.test.js
node cli.js my-readings.csv --today 2026-12-20   # meters are created from the CSV's meter names
```

## Example output (sample data)

The files in `samples/` are **made-up sample data**: an electricity meter whose geyser thermostat failed a week ago (plus one mistyped reading) and a water meter with a running-toilet leak confirmed by a night-time no-use check.

```

== Home electricity (electricity, kWh) ==
Readings: 48, last 14 Dec 2026 = 45955.1 kWh
Last 14 days: 10.2 kWh/day on average
Bill cycle 5 Dec – 4 Jan: used 112 kWh so far (₹529.89), heading for 336 kWh ≈ ₹1,872.22
  passes the 200 kWh slab around 22 Dec
  stay under 200 kWh: keep to 4.06 kWh/day (saves ≈ ₹907.22)
[!!] Usage has stayed high for 8 days (since 6 Dec)
     12.6 kWh/day vs normal 7.44 kWh/day, about 41.7 kWh extra so far. Check for something left running: geyser, water pump, AC/heater, an iron, or a faulty fridge or geyser thermostat.
[ !] Check the reading 46471 on 17 Oct
     It is higher than the later reading 45479, so it is left out of the usage figures. Fix or delete it if it was mistyped.

== Water (municipal) (water, kL) ==
Readings: 41, last 14 Dec 2026 = 1348.142 kL
Last 14 days: 864 L/day on average
Bill cycle 1 Dec – 31 Dec: used 11.8 kL so far (₹147.78), heading for 27.3 kL ≈ ₹352.53
  passes the 25 kL slab around 29 Dec
  stay under 25 kL: keep to 746 L/day (saves ≈ ₹59.53)
[!!] Usage has stayed high for 8 days (since 6 Dec)
     1,004 L/day vs normal 660 L/day, about 2.66 kL extra so far. A constant leak looks exactly like this: a running toilet flush, dripping tap, overflowing overhead tank or a hidden pipe leak.
[!!] Meter moved during the no-use check on 12 Dec
     88 L in 7 h with nothing in use: a leak or a device you didn't know was on, about 302 L/day.
```

## Project layout

```
index.html          page and styles
app.js              UI wiring only (render, forms, storage, CSV files)
cli.js              terminal report
src/dates.js        date/time parsing; wall-clock times kept as UTC ms (no DST drift)
src/readings.js     sorting, duplicates, rollovers, meter replacement, typo detection
src/usage.js        daily series, baselines, spike / sustained / no-use / stale alerts
src/tariff.js       slab parsing, telescopic and whole-slab bills, cycle projection
src/csv.js          CSV import/export
src/meters.js       per-kind defaults and the one-call meter report
src/sample.js       generator for the labelled sample data
test/               node:test suites (36 tests)
```

## Design notes and limitations

- **Even use between readings** is an assumption; the more often you read, the sharper the chart. Partial edge days are scaled to a full-day rate, and slivers under half a day are left out.
- **The baseline is a median**, so one wild day doesn't move "normal". It needs 7 days of data in the previous 4 weeks before alerts begin, and it slowly adapts: a leak left alone for a month becomes the new normal. Fix leaks early.
- **Typo detection** can't tell which reading is wrong when only two disagree; it flags the one that breaks the longest consistent run.
- **Projection is linear** at the last 14 days' pace and fills cycle days before your first reading at that pace (and says so).
- **Tariffs are simplified**: slabs + a fixed charge. Real bills add taxes, fuel surcharges, minimum charges and time-of-day rates. The default slabs are illustrative examples only; copy your own board's tariff card.
- Browser storage can be cleared; export a CSV now and then.

## Ideas to extend this

1. **Photo reading**: read the digits from a photo of the dial with on-device OCR (e.g. Tesseract.js) so entering a reading is one tap.
2. **Appliance attribution**: let the user log "geyser on 30 min" style events and estimate each appliance's share by regression on daily usage.
3. **Reminders**: export an .ics with a recurring "read the meter" event, and a monthly "do a no-use check" one (reuse the calendar code from Day 006).
