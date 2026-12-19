#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { InputError, parseSemester } from "./parse.js";
import { parseDate, prettyDate, todayDay } from "./dates.js";
import { analyse, planDaysOff, whatIf } from "./planner.js";
import { formatOutcomes, formatPlan, formatReport } from "./format.js";
const USAGE = `Usage: attendance <semester.txt> [options]

  --plan                 list the whole days you can take off and still stay above target
  --only Mon,Fri         with --plan: only consider these weekdays (long weekends)
  --reserve N            with --plan: keep N classes per subject unspent (overrides the file)
  --skip DATE[,DATE...]  what-if: end-of-term % per subject if you skip these dates
  --as-of today          use today's date instead of the "as of" line in the file
  --json                 machine-readable output

Exit code: 0 if every subject can still finish at target, 1 if any can't, 2 on bad input.`;
const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
function fail(msg) {
    process.stderr.write(`${msg}\n`);
    process.exit(2);
}
function main(argv) {
    if (!argv.length || argv.includes("-h") || argv.includes("--help")) {
        process.stdout.write(`${USAGE}\n`);
        return argv.length ? 0 : 2;
    }
    let file = null;
    let doPlan = false;
    let json = false;
    let only;
    let reserve;
    let skip = null;
    let asOfToday = false;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => (i + 1 < argv.length ? argv[++i] : fail(`${a} needs a value\n\n${USAGE}`));
        if (a === "--plan")
            doPlan = true;
        else if (a === "--json")
            json = true;
        else if (a === "--only") {
            only = next().split(",").map((d) => {
                const v = DAYS[d.trim().slice(0, 3).toLowerCase()];
                return v === undefined ? fail(`--only: "${d}" is not a weekday`) : v;
            });
        }
        else if (a === "--reserve") {
            const v = next();
            if (!/^\d+$/.test(v))
                fail(`--reserve must be a whole number`);
            reserve = Number(v);
        }
        else if (a === "--skip") {
            skip = next().split(",").map((d) => {
                const v = parseDate(d);
                return v === null ? fail(`--skip: "${d}" is not a date (use 2027-01-08 or 08/01/2027)`) : v;
            });
            skip = [...new Set(skip)].sort((x, y) => x - y);
        }
        else if (a === "--as-of") {
            if (next() !== "today")
                fail(`--as-of only accepts "today" (put other dates in the file)`);
            asOfToday = true;
        }
        else if (a.startsWith("-"))
            fail(`unknown option ${a}\n\n${USAGE}`);
        else if (file === null)
            file = a;
        else
            fail(`only one semester file, got "${file}" and "${a}"`);
    }
    if (file === null)
        fail(USAGE);
    let text;
    try {
        text = readFileSync(file, "utf8");
    }
    catch (e) {
        fail(`can't read ${file}: ${e.message}`);
    }
    let sem;
    try {
        sem = parseSemester(text);
    }
    catch (e) {
        if (e instanceof InputError)
            fail(`${file} has problems:\n${e.problems.map((p) => `  ${p.line ? `line ${p.line}: ` : ""}${p.message}`).join("\n")}`);
        throw e;
    }
    if (asOfToday)
        sem.asOf = todayDay();
    if (reserve !== undefined)
        sem.reserve = reserve;
    const report = analyse(sem);
    const plan = doPlan ? planDaysOff(report, { allowedWeekdays: only }) : null;
    const outcomes = skip ? whatIf(report, skip) : null;
    if (skip) {
        const teaching = new Set(report.days.map((d) => d.date));
        for (const d of skip)
            if (!teaching.has(d))
                process.stderr.write(`note: ${prettyDate(d)} has no classes in the plan (holiday, weekend or outside the term) — skipping it changes nothing\n`);
    }
    if (json) {
        const iso = (d) => (d === null ? null : new Date(d * 86400000).toISOString().slice(0, 10));
        process.stdout.write(JSON.stringify({
            teachingDaysLeft: report.days.length,
            subjects: report.subjects.map((s) => ({ ...s, backOnTrack: iso(s.backOnTrack) })),
            plan: plan && { daysOff: plan.skip.map((d) => ({ date: iso(d.date), classes: Object.fromEntries(d.classes) })), outcomes: plan.outcomes },
            whatIf: outcomes,
        }, (_, v) => (v === Infinity ? null : v), 2) + "\n");
    }
    else {
        process.stdout.write(formatReport(report) + "\n");
        if (plan)
            process.stdout.write("\n" + formatPlan(report, plan) + "\n");
        if (outcomes)
            process.stdout.write(`\nWhat if you skip ${skip.map(prettyDate).join(", ")}:\n${formatOutcomes(outcomes)}\n`);
    }
    return report.subjects.some((s) => s.status === "lost" || s.status === "condonation") ? 1 : 0;
}
process.exitCode = main(process.argv.slice(2));
