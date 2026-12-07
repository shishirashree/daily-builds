#!/usr/bin/env node
// Command-line front end: check your courses, or let it plan your electives.
import { readFileSync, writeFileSync } from "node:fs";
import { parseTimetable, fmtDate, fmtTime } from "./parse.js";
import { analyze } from "./analyze.js";
import { plan, basketsFromExams } from "./plan.js";
import { toIcs } from "./ics.js";
const USAGE = `Usage:
  exam-clash <timetable.csv> --courses CS301,CS305,...   check a set of courses
  exam-clash <timetable.csv> --plan [--pick "Basket=2"]  rank elective combinations
Options:
  --min-gap <mins>   same-day gap below this is "tight" (default 60)
  --month-first      read 03/04/2026 as March 4 (default: day first)
  --ics <file>       also write the checked/best plan's exams to a calendar file
  --top <n>          how many plans to show with --plan (default 3)`;
function line(e) {
    return `${fmtDate(e.date).padEnd(10)} ${fmtTime(e.start).padStart(8)}–${fmtTime(e.end).padEnd(8)}  ${e.code.padEnd(7)} ${e.name}${e.venue ? `  (${e.venue})` : ""}`;
}
export function formatReport(r) {
    const out = [];
    if (r.unknown.length)
        out.push(`! Not in the timetable: ${r.unknown.join(", ")}`);
    if (!r.exams.length) {
        out.push("No exams selected.");
        return out.join("\n");
    }
    out.push(`${r.exams.length} exams from ${fmtDate(r.span.first)} to ${fmtDate(r.span.last)} (${r.span.days} days)`, "");
    for (const p of r.prep) {
        const gap = p.daysSincePrevious === null ? "" : p.daysSincePrevious === 0 ? "  [no day off before]" : `  [${p.daysSincePrevious} day${p.daysSincePrevious === 1 ? "" : "s"} to prepare]`;
        out.push("  " + line(p.exam) + gap);
    }
    out.push("");
    if (r.clashes.length) {
        out.push(`CLASHES (${r.clashes.length}):`);
        for (const c of r.clashes)
            out.push(`  ✗ ${c.a.code} and ${c.b.code} overlap by ${c.overlap} min on ${fmtDate(c.a.date)}`);
    }
    else
        out.push("✓ No clashes.");
    for (const s of r.sameDay)
        out.push(`  ${s.tight ? "!" : "·"} ${s.a.code} then ${s.b.code} on ${fmtDate(s.a.date)} with ${s.gap} min between${s.tight ? " (tight)" : ""}`);
    for (const s of r.streaks)
        out.push(`  · ${s.days} exam days in a row: ${fmtDate(s.from)} – ${fmtDate(s.to)}`);
    return out.join("\n");
}
function main(argv) {
    const args = argv.slice(2);
    const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
    const file = args.find((a, i) => !a.startsWith("--") && (i === 0 || !["--courses", "--min-gap", "--ics", "--top", "--pick"].includes(args[i - 1])));
    if (!file || args.includes("--help")) {
        console.log(USAGE);
        return file ? 0 : 2;
    }
    let text;
    try {
        text = readFileSync(file, "utf8");
    }
    catch {
        console.error(`Can't read ${file}`);
        return 2;
    }
    const { exams, errors } = parseTimetable(text, { dayFirst: !args.includes("--month-first") });
    for (const e of errors)
        console.error(`line ${e.line}: ${e.message}`);
    if (!exams.length)
        return 2;
    const minGap = flag("--min-gap") ? Number(flag("--min-gap")) : 60;
    const icsFile = flag("--ics");
    if (args.includes("--plan")) {
        const pick = {};
        for (let i = 0; i < args.length; i++)
            if (args[i] === "--pick") {
                const [k, v] = args[i + 1].split("=");
                pick[k] = Number(v);
            }
        const { core, baskets } = basketsFromExams(exams, pick);
        if (!baskets.length) {
            console.error("No elective baskets: add a 'group' column naming each elective's basket.");
            return 2;
        }
        const res = plan(exams, core, baskets, { minGap, top: Number(flag("--top") ?? 3) });
        console.log(`Core: ${core.join(", ")}`);
        for (const b of baskets)
            console.log(`${b.name}: pick ${b.pick} of ${b.options.join(", ")}`);
        console.log(`\n${res.clashFree} of ${res.checked} combinations are clash-free${res.checked < res.total ? ` (checked first ${res.checked} of ${res.total})` : ""}.\n`);
        res.plans.forEach((p, i) => { console.log(`#${i + 1}  electives: ${p.codes.join(", ")}`); console.log(formatReport(p.report)); console.log(""); });
        if (icsFile && res.plans[0]) {
            writeFileSync(icsFile, toIcs(res.plans[0].report.exams));
            console.log(`Wrote ${icsFile}`);
        }
        return res.plans[0]?.report.clashes.length ? 1 : 0;
    }
    const courses = flag("--courses");
    if (!courses) {
        console.error("Pass --courses CODE1,CODE2,... or --plan.\n\n" + USAGE);
        return 2;
    }
    const r = analyze(exams, courses.split(","), { minGap });
    console.log(formatReport(r));
    if (icsFile) {
        writeFileSync(icsFile, toIcs(r.exams));
        console.log(`\nWrote ${icsFile}`);
    }
    return r.clashes.length ? 1 : 0;
}
process.exitCode = main(process.argv);
