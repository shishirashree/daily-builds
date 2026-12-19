// Reads the plain-text semester file. See samples/sem-3.txt for the format.
//
//   as of: 2026-12-19        <- the date your attended/held counts are up to
//   last day: 2027-02-27     <- last teaching day of the term
//   target: 75               <- minimum attendance (per subject unless overridden)
//   condonation: 65          <- optional: medical/condonation floor
//   reserve: 1               <- optional: classes per subject to keep spare for sick days
//
//   [subjects]
//   DBMS        18/24
//   DBMS Lab     8/10  @80   <- per-subject target
//
//   [timetable]
//   Mon: DBMS, OS, Maths
//   Tue: DBMS Lab x2         <- a 2-period lab counts as 2 classes
//   Sat (1,3): Maths         <- only on the 1st and 3rd Saturday of the month
//
//   [holidays]
//   2026-12-25 Christmas
//   2026-12-28..2027-01-01 Winter break
import { parseDate } from "./dates.js";
export class InputError extends Error {
    constructor(problems) {
        super(problems.map((p) => (p.line ? `line ${p.line}: ${p.message}` : p.message)).join("\n"));
        this.name = "InputError";
        this.problems = problems;
    }
}
const DAY_NAMES = {
    sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
function editDistance(a, b) {
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let diag = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const up = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
            diag = up;
        }
    }
    return prev[b.length];
}
function parsePercent(text) {
    const m = /^(\d{1,3}(?:\.\d+)?)\s*%?$/.exec(text.trim());
    if (!m)
        return null;
    const v = Number(m[1]);
    return v > 0 && v <= 100 ? v : null;
}
export function parseSemester(text) {
    const problems = [];
    const err = (line, message) => problems.push({ line, message });
    let asOf = null;
    let sawAsOf = false;
    let sawLastDay = false;
    let lastDay = null;
    let target = 75;
    let condonation = null;
    let reserve = 0;
    const subjects = [];
    const rawSlots = [];
    const holidays = [];
    let section = "";
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    lines.forEach((raw, i) => {
        const n = i + 1;
        const line = raw.replace(/(^|\s)#.*$/, "").trim();
        if (!line)
            return;
        const sec = /^\[([^\]]+)\]$/.exec(line);
        if (sec) {
            section = sec[1].trim().toLowerCase();
            if (!["subjects", "timetable", "holidays"].includes(section)) {
                err(n, `unknown section [${sec[1]}] — use [subjects], [timetable] or [holidays]`);
            }
            return;
        }
        if (!section) {
            const kv = /^([a-z ]+?)\s*:\s*(.+)$/i.exec(line);
            if (!kv)
                return err(n, `expected "key: value" (e.g. "target: 75") before the first [section]`);
            const key = kv[1].toLowerCase();
            const value = kv[2].trim();
            if (key === "as of" || key === "today" || key === "counts as of") {
                sawAsOf = true;
                asOf = parseDate(value);
                if (asOf === null)
                    err(n, `"${value}" is not a date — write it as 2026-12-19 or 19/12/2026`);
            }
            else if (key === "last day" || key === "term ends" || key === "last working day") {
                sawLastDay = true;
                lastDay = parseDate(value);
                if (lastDay === null)
                    err(n, `"${value}" is not a date — write it as 2027-02-27 or 27/02/2027`);
            }
            else if (key === "target" || key === "minimum") {
                const v = parsePercent(value);
                if (v === null)
                    err(n, `target must be a percentage between 1 and 100, got "${value}"`);
                else
                    target = v;
            }
            else if (key === "condonation") {
                const v = parsePercent(value);
                if (v === null)
                    err(n, `condonation must be a percentage between 1 and 100, got "${value}"`);
                else
                    condonation = v;
            }
            else if (key === "reserve") {
                if (!/^\d+$/.test(value))
                    err(n, `reserve must be a whole number of classes, got "${value}"`);
                else
                    reserve = Number(value);
            }
            else {
                err(n, `unknown setting "${kv[1]}" — expected as of, last day, target, condonation or reserve`);
            }
            return;
        }
        if (section === "subjects") {
            const m = /^(.+?)\s+(\d+)\s*(?:\/|of|out of)\s*(\d+)(?:\s+@\s*(\S+))?$/i.exec(line);
            if (!m)
                return err(n, `expected "Subject attended/held", e.g. "DBMS 18/24", got "${line}"`);
            const name = m[1].trim();
            const attended = Number(m[2]);
            const held = Number(m[3]);
            let t = target;
            if (m[4] !== undefined) {
                const v = parsePercent(m[4]);
                if (v === null)
                    return err(n, `"@${m[4]}" is not a valid target percentage`);
                t = v;
            }
            if (attended > held)
                return err(n, `${name}: attended (${attended}) can't be more than classes held (${held})`);
            if (subjects.some((s) => s.name.toLowerCase() === name.toLowerCase()))
                return err(n, `${name} is listed twice`);
            subjects.push({ name, attended, held, target: m[4] !== undefined ? t : NaN });
            return;
        }
        if (section === "timetable") {
            const m = /^([a-z]+)\s*(?:\(([\d,\s]+)\))?\s*:\s*(.*)$/i.exec(line);
            if (!m)
                return err(n, `expected "Mon: Subject, Subject", got "${line}"`);
            const wd = DAY_NAMES[m[1].toLowerCase()];
            if (wd === undefined)
                return err(n, `"${m[1]}" is not a day of the week`);
            let weeks = null;
            if (m[2] !== undefined) {
                weeks = m[2].split(",").map((w) => Number(w.trim()));
                if (weeks.some((w) => !Number.isInteger(w) || w < 1 || w > 5)) {
                    return err(n, `week numbers in (${m[2]}) must be between 1 and 5, e.g. "Sat (1,3)"`);
                }
            }
            const names = [];
            for (const part of m[3].split(",")) {
                const p = part.trim();
                if (!p)
                    continue;
                const sm = /^(.+?)(?:\s*[x×*]\s*(\d+))?$/i.exec(p);
                const count = sm[2] === undefined ? 1 : Number(sm[2]);
                if (count < 1)
                    return err(n, `${sm[1]}: a class can't count as 0 periods`);
                names.push({ name: sm[1].trim(), count });
            }
            rawSlots.push({ line: n, rule: { weekday: wd, weeks, slots: [] }, names });
            return;
        }
        if (section === "holidays") {
            const D = String.raw `\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}`;
            const m = new RegExp(`^(${D})(?:\\s*(?:\\.\\.|–|—|to)\\s*(${D}))?(?:\\s+(.*))?$`, "i").exec(line);
            const from = m ? parseDate(m[1]) : null;
            const to = m && m[2] !== undefined ? parseDate(m[2]) : from;
            if (!m || from === null || to === null)
                return err(n, `expected "2027-01-26 Label" or "2026-12-28..2027-01-01 Label", got "${line}"`);
            if (to < from)
                return err(n, `holiday range ends before it starts`);
            holidays.push({ from, to, label: (m[3] ?? "").trim() || "Holiday" });
        }
    });
    if (!sawAsOf) {
        err(0, `missing "as of: YYYY-MM-DD" — the date your attended/held counts are up to`);
    }
    if (!sawLastDay) {
        err(0, `missing "last day: YYYY-MM-DD" — the last teaching day of the term`);
    }
    if (asOf !== null && lastDay !== null && lastDay < asOf)
        err(0, `the last day of term is before the "as of" date`);
    if (condonation !== null && condonation >= target)
        err(0, `condonation (${condonation}%) should be below the target (${target}%)`);
    if (subjects.length === 0)
        err(0, `no subjects found — add a [subjects] section with lines like "DBMS 18/24"`);
    for (const s of subjects)
        if (Number.isNaN(s.target))
            s.target = target;
    const timetable = [];
    for (const { line, rule, names } of rawSlots) {
        for (const { name, count } of names) {
            const subject = subjects.find((s) => s.name.toLowerCase() === name.toLowerCase());
            if (!subject) {
                const close = subjects
                    .map((s) => ({ s, d: editDistance(s.name.toLowerCase(), name.toLowerCase()) }))
                    .sort((x, y) => x.d - y.d)[0];
                const hint = close && close.d <= Math.max(2, Math.floor(name.length / 3)) ? ` — did you mean "${close.s.name}"?` : "";
                err(line, `"${name}" is not in [subjects]${hint}`);
                continue;
            }
            rule.slots.push({ subject: subject.name, count });
        }
        if (rule.slots.length)
            timetable.push(rule);
    }
    if (subjects.length && rawSlots.length === 0)
        err(0, `no [timetable] found — add lines like "Mon: DBMS, OS"`);
    if (problems.length)
        throw new InputError(problems);
    return { asOf: asOf, lastDay: lastDay, target, condonation, reserve, subjects, timetable, holidays };
}
