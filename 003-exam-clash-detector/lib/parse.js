// Parsing an exam timetable CSV into clean Exam records.
// Real timetables arrive in many shapes (exported from Excel, typed by an exam cell),
// so headers, dates and times are accepted in the common formats and every
// problem is reported with its line number instead of being silently dropped.
/** Split CSV text into rows of fields. Handles quotes, escaped quotes, CRLF and embedded newlines. */
export function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    const src = text.replace(/^﻿/, "");
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (inQuotes) {
            if (c === '"') {
                if (src[i + 1] === '"') {
                    field += '"';
                    i++;
                }
                else
                    inQuotes = false;
            }
            else
                field += c;
        }
        else if (c === '"') {
            inQuotes = true;
        }
        else if (c === ",") {
            row.push(field);
            field = "";
        }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && src[i + 1] === "\n")
                i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
        }
        else
            field += c;
    }
    if (field !== "" || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}
const HEADER_ALIASES = {
    code: ["code", "course code", "course", "subject code", "paper code", "course id", "module code"],
    name: ["name", "course name", "title", "course title", "subject", "subject name", "paper", "module"],
    date: ["date", "exam date", "day"],
    start: ["start", "start time", "from", "time", "timing", "slot time"],
    end: ["end", "end time", "to", "till"],
    duration: ["duration", "duration (mins)", "duration mins", "mins", "minutes", "duration_min"],
    venue: ["venue", "room", "hall", "location", "centre", "center"],
    group: ["group", "basket", "elective group", "elective", "category", "slot", "pool"],
};
function normHeader(h) {
    return h.trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
}
/** Map each known field to its column index, or -1. */
export function mapHeaders(header) {
    const norm = header.map(normHeader);
    const out = {};
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
        out[key] = norm.findIndex((h) => aliases.includes(h));
    }
    return out;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function isoDate(y, m, d) {
    if (y < 100)
        y += 2000;
    if (m < 1 || m > 12 || d < 1)
        return null;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > dim)
        return null;
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
/** Parse a date in ISO, DD/MM/YYYY (or MM/DD with dayFirst=false), "12 Dec 2026" or "Dec 12, 2026". */
export function parseDate(raw, dayFirst = true) {
    const s = raw.trim().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, "");
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
    if (m)
        return isoDate(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
    if (m)
        return dayFirst ? isoDate(+m[3], +m[2], +m[1]) : isoDate(+m[3], +m[1], +m[2]);
    m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3})[a-z]*\.?,?[\s-]+(\d{2}|\d{4})$/i.exec(s);
    if (m) {
        const mi = MONTHS.indexOf(m[2].toLowerCase());
        return mi < 0 ? null : isoDate(+m[3], mi + 1, +m[1]);
    }
    m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s);
    if (m) {
        const mi = MONTHS.indexOf(m[1].toLowerCase());
        return mi < 0 ? null : isoDate(+m[3], mi + 1, +m[2]);
    }
    return null;
}
/** Parse "14:00", "9.30", "9:30 AM", "2 PM", "1400" into minutes after midnight. */
export function parseTime(raw) {
    const s = raw.trim().toLowerCase().replace(/\s+/g, "");
    const m = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a\.m\.|p\.m\.)?$/.exec(s) ?? /^(\d{2})(\d{2})()$/.exec(s);
    if (!m)
        return null;
    let h = +m[1];
    const min = m[2] ? +m[2] : 0;
    const ampm = m[3] ? m[3][0] : "";
    if (min > 59)
        return null;
    if (ampm) {
        if (h < 1 || h > 12)
            return null;
        if (ampm === "p" && h !== 12)
            h += 12;
        if (ampm === "a" && h === 12)
            h = 0;
    }
    else if (h > 23)
        return null;
    return h * 60 + min;
}
/** Parse a duration like "180", "3h", "2h30m", "2.5 hrs", "1:30". Returns minutes. */
export function parseDuration(raw) {
    const s = raw.trim().toLowerCase().replace(/\s+/g, "");
    let m = /^(\d+)(?:m|min|mins|minutes)?$/.exec(s);
    if (m)
        return +m[1];
    m = /^(\d+(?:\.\d+)?)(?:h|hr|hrs|hours?)$/.exec(s);
    if (m)
        return Math.round(+m[1] * 60);
    m = /^(\d+)h(?:rs?)?(\d+)m(?:ins?)?$/.exec(s);
    if (m)
        return +m[1] * 60 + +m[2];
    m = /^(\d+):(\d{2})$/.exec(s);
    if (m)
        return +m[1] * 60 + +m[2];
    return null;
}
/** Parse a whole timetable CSV. Never throws on bad rows: they go into `errors`. */
export function parseTimetable(text, opts = {}) {
    const dayFirst = opts.dayFirst ?? true;
    const rows = parseCsv(text);
    const errors = [];
    const exams = [];
    const headerIdx = rows.findIndex((r) => r.some((f) => f.trim() !== ""));
    if (headerIdx < 0)
        return { exams, errors: [{ line: 1, message: "The file is empty." }] };
    const cols = mapHeaders(rows[headerIdx]);
    const missing = ["code", "date", "start"].filter((k) => cols[k] < 0);
    if (missing.length) {
        return {
            exams,
            errors: [{
                    line: headerIdx + 1,
                    message: `Missing required column(s): ${missing.join(", ")}. Expected headers like: code, name, date, start, end (or duration), venue, group.`,
                }],
        };
    }
    if (cols.end < 0 && cols.duration < 0 && !rows.slice(headerIdx + 1).some((r) => /[-–]|\bto\b/i.test(r[cols.start] ?? ""))) {
        errors.push({ line: headerIdx + 1, message: "No end or duration column; exams without an end time are assumed to last 3 hours." });
    }
    const get = (r, k) => (cols[k] >= 0 ? (r[cols[k]] ?? "").trim() : "");
    for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        const line = i + 1;
        if (r.every((f) => f.trim() === ""))
            continue;
        const code = get(r, "code").toUpperCase().replace(/\s+/g, "");
        if (!code) {
            errors.push({ line, message: "Missing course code." });
            continue;
        }
        const rawDate = get(r, "date");
        const date = parseDate(rawDate, dayFirst);
        if (!date) {
            errors.push({ line, message: `${code}: can't read the date "${rawDate}".` });
            continue;
        }
        let rawStart = get(r, "start");
        let rawEnd = get(r, "end");
        const range = /^(.+?)\s*(?:-|–|—|\bto\b)\s*(.+)$/i.exec(rawStart);
        if (range && parseTime(range[1]) !== null) {
            rawStart = range[1];
            if (!rawEnd)
                rawEnd = range[2];
        }
        const start = parseTime(rawStart);
        if (start === null) {
            errors.push({ line, message: `${code}: can't read the start time "${rawStart}".` });
            continue;
        }
        let end = null;
        if (rawEnd) {
            end = parseTime(rawEnd);
            if (end === null) {
                errors.push({ line, message: `${code}: can't read the end time "${rawEnd}".` });
                continue;
            }
            // "2:00" after a 10:00 start in a 12-hour sheet almost always means 2 PM.
            if (end <= start && end + 720 > start && end < 720 && !/[ap]/i.test(rawEnd))
                end += 720;
        }
        else {
            const rawDur = get(r, "duration");
            if (rawDur) {
                const d = parseDuration(rawDur);
                if (d === null || d <= 0) {
                    errors.push({ line, message: `${code}: can't read the duration "${rawDur}".` });
                    continue;
                }
                end = start + d;
            }
            else
                end = start + 180;
        }
        if (end <= start) {
            errors.push({ line, message: `${code}: ends (${fmtTime(end)}) before it starts (${fmtTime(start)}).` });
            continue;
        }
        if (end > 24 * 60) {
            errors.push({ line, message: `${code}: runs past midnight.` });
            continue;
        }
        exams.push({ code, name: get(r, "name") || code, date, start, end, venue: get(r, "venue"), group: get(r, "group"), line });
    }
    if (!exams.length && !errors.length)
        errors.push({ line: headerIdx + 1, message: "No exam rows found under the header." });
    exams.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.code.localeCompare(b.code));
    return { exams, errors };
}
export function fmtTime(min) {
    const h = Math.floor(min / 60), m = min % 60;
    const h12 = ((h + 11) % 12) + 1;
    return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Day number since 1970-01-01, computed in UTC so time zones never shift a date. */
export function dayNumber(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}
export function isoFromDay(n) {
    return new Date(n * 86400000).toISOString().slice(0, 10);
}
export function fmtDate(iso) {
    const dt = new Date(dayNumber(iso) * 86400000);
    return `${DOW[dt.getUTCDay()]} ${dt.getUTCDate()} ${MON[dt.getUTCMonth()]}`;
}
