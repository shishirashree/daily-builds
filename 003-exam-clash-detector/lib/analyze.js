// Analysing a chosen set of courses: clashes, same-day pile-ups, back-to-back runs, prep gaps.
import { dayNumber } from "./parse.js";
export function selectExams(all, codes) {
    const want = [...new Set([...codes].map((c) => c.trim().toUpperCase().replace(/\s+/g, "")).filter(Boolean))];
    const known = new Set(all.map((e) => e.code));
    const set = new Set(want);
    return { exams: all.filter((e) => set.has(e.code)), unknown: want.filter((c) => !known.has(c)) };
}
export function analyze(all, codes, opts = {}) {
    const minGap = opts.minGap ?? 60;
    const streakLength = Math.max(2, opts.streakLength ?? 2);
    const { exams: picked, unknown } = selectExams(all, codes);
    const exams = [...picked].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.code.localeCompare(b.code));
    const clashes = [];
    const sameDay = [];
    for (let i = 0; i < exams.length; i++) {
        for (let j = i + 1; j < exams.length && exams[j].date === exams[i].date; j++) {
            const a = exams[i], b = exams[j];
            if (a.code === b.code)
                continue; // two papers of one course (theory + practical) are the course's own business
            const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
            if (overlap > 0)
                clashes.push({ a, b, overlap });
            else {
                const gap = b.start - a.end;
                sameDay.push({ a, b, gap, tight: gap < minGap });
            }
        }
    }
    // Only report the same-day gap between neighbours, not every pair on a three-exam day.
    const neighbourPairs = sameDay.filter((p) => !exams.some((x) => x.date === p.a.date && x !== p.a && x !== p.b && x.start >= p.a.end && x.end <= p.b.start));
    const days = [...new Set(exams.map((e) => dayNumber(e.date)))].sort((x, y) => x - y);
    const streaks = [];
    let runStart = 0;
    for (let k = 1; k <= days.length; k++) {
        if (k === days.length || days[k] !== days[k - 1] + 1) {
            const len = k - runStart;
            if (len >= streakLength) {
                const set = new Set(days.slice(runStart, k));
                const ex = exams.filter((e) => set.has(dayNumber(e.date)));
                streaks.push({ from: ex[0].date, to: ex[ex.length - 1].date, days: len, exams: ex });
            }
            runStart = k;
        }
    }
    const prep = exams.map((exam, i) => {
        const prevDay = i === 0 ? null : dayNumber(exams[i - 1].date);
        const d = dayNumber(exam.date);
        return { exam, daysSincePrevious: prevDay === null ? null : Math.max(0, d - prevDay - 1) };
    });
    const span = exams.length
        ? { first: exams[0].date, last: exams[exams.length - 1].date, days: dayNumber(exams[exams.length - 1].date) - dayNumber(exams[0].date) + 1 }
        : null;
    const verdict = !exams.length ? "empty" : clashes.length ? "clash" : neighbourPairs.some((p) => p.tight) ? "tight" : "ok";
    return { exams, unknown, clashes, sameDay: neighbourPairs, streaks, prep, span, verdict };
}
/** A lower score is a kinder timetable. Clashes dominate everything else. */
export function score(r) {
    const tight = r.sameDay.filter((p) => p.tight).length;
    const longest = r.streaks.reduce((m, s) => Math.max(m, s.days), 0);
    const zeroPrep = r.prep.filter((p) => p.daysSincePrevious === 0).length;
    return r.clashes.length * 10000 + tight * 500 + r.sameDay.length * 100 + longest * 20 + zeroPrep * 5;
}
