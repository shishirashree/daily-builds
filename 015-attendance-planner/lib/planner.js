// Turns the semester file into answers: classes left per subject, how many you
// can still miss, when you'll be back above the line, and which whole days
// you can take off without any subject dropping below its target.
import { weekday, weekOfMonth } from "./dates.js";
import { canMissNow, finalPercent, meetsTarget, mustAttendNow, percent, termBudget } from "./math.js";
function holidayLabel(sem, date) {
    for (const h of sem.holidays)
        if (date >= h.from && date <= h.to)
            return h.label;
    return null;
}
/** Every teaching day after the as-of date up to and including the last day. */
export function classDays(sem) {
    const out = [];
    for (let d = sem.asOf + 1; d <= sem.lastDay; d++) {
        if (holidayLabel(sem, d) !== null)
            continue;
        const wd = weekday(d);
        const wk = weekOfMonth(d);
        const classes = new Map();
        for (const rule of sem.timetable) {
            if (rule.weekday !== wd)
                continue;
            if (rule.weeks && !rule.weeks.includes(wk))
                continue;
            for (const s of rule.slots)
                classes.set(s.subject, (classes.get(s.subject) ?? 0) + s.count);
        }
        if (classes.size)
            out.push({ date: d, classes });
    }
    return out;
}
function remainingBySubject(days) {
    const m = new Map();
    for (const day of days)
        for (const [s, c] of day.classes)
            m.set(s, (m.get(s) ?? 0) + c);
    return m;
}
function backOnTrack(subject, days) {
    let a = subject.attended;
    let h = subject.held;
    if (meetsTarget(a, h, subject.target))
        return null;
    for (const day of days) {
        const c = day.classes.get(subject.name);
        if (!c)
            continue;
        a += c;
        h += c;
        if (meetsTarget(a, h, subject.target))
            return day.date;
    }
    return null;
}
export function analyse(sem) {
    const days = classDays(sem);
    const remaining = remainingBySubject(days);
    const subjects = sem.subjects.map((s) => {
        const r = remaining.get(s.name) ?? 0;
        const budget = termBudget(s.attended, s.held, r, s.target);
        const bestFinal = finalPercent(s.attended, s.held, r);
        const pct = percent(s.attended, s.held);
        const now = meetsTarget(s.attended, s.held, s.target);
        let status;
        if (budget < 0)
            status = sem.condonation !== null && bestFinal + 1e-9 >= sem.condonation ? "condonation" : "lost";
        else if (!now)
            status = "recover";
        else
            status = budget <= Math.max(1, sem.reserve) ? "tight" : "safe";
        return {
            name: s.name,
            attended: s.attended,
            held: s.held,
            target: s.target,
            percent: pct,
            remaining: r,
            canMiss: Math.max(0, Math.min(r, budget)),
            shortBy: Math.min(0, budget),
            mustAttend: mustAttendNow(s.attended, s.held, s.target),
            backOnTrack: backOnTrack(s, days),
            canMissNow: canMissNow(s.attended, s.held, s.target),
            bestFinal,
            status,
        };
    });
    return { semester: sem, days, subjects };
}
/** End-of-term percentage per subject if you skip exactly these dates and attend everything else. */
export function whatIf(report, skip) {
    const skipSet = new Set(skip);
    const missed = new Map();
    for (const day of report.days) {
        if (!skipSet.has(day.date))
            continue;
        for (const [s, c] of day.classes)
            missed.set(s, (missed.get(s) ?? 0) + c);
    }
    return report.subjects.map((s) => {
        const m = missed.get(s.name) ?? 0;
        const a = s.attended + s.remaining - m;
        const h = s.held + s.remaining;
        return { name: s.name, missed: m, finalPercent: finalPercent(s.attended, s.held, s.remaining, m), target: s.target, ok: meetsTarget(a, h, s.target) };
    });
}
/**
 * Pick as many whole days off as possible such that every subject still ends
 * the term at or above its target, keeping `reserve` classes per subject
 * unspent for days you'll be ill or the bus doesn't come.
 *
 * Choosing the largest such set is a multi-dimensional knapsack, so this is a
 * greedy: repeatedly take the day that uses the smallest share of the slack it
 * touches (a Friday with one easy subject beats a Tuesday with three tight
 * ones). Ties go to the earlier date. A subject below target now is not
 * skipped until attending every class has brought it back to target, and one
 * that can't reach target this term is never skipped.
 *
 * `allowedWeekdays` optionally restricts which weekdays are considered
 * (e.g. [1, 5] for Mondays and Fridays to stretch weekends).
 */
export function planDaysOff(report, opts = {}) {
    const reserve = opts.reserve ?? report.semester.reserve;
    const slack = new Map();
    for (const s of report.subjects)
        slack.set(s.name, s.status === "safe" || s.status === "tight" || s.status === "recover" ? Math.max(0, s.canMiss - reserve) : 0);
    // A subject that is below target right now must be climbed back first: no
    // day containing it is skipped until the date it is back on track.
    const climbUntil = new Map();
    for (const s of report.subjects) {
        if (s.status === "recover")
            climbUntil.set(s.name, s.backOnTrack ?? Infinity);
    }
    let candidates = report.days.filter((d) => (!opts.allowedWeekdays || opts.allowedWeekdays.includes(weekday(d.date))) &&
        [...d.classes.keys()].every((s) => d.date > (climbUntil.get(s) ?? -Infinity)));
    const chosen = [];
    const fits = (d) => [...d.classes].every(([s, c]) => (slack.get(s) ?? 0) >= c);
    const cost = (d) => [...d.classes].reduce((sum, [s, c]) => sum + c / slack.get(s), 0);
    for (;;) {
        candidates = candidates.filter(fits);
        if (!candidates.length)
            break;
        let best = candidates[0];
        let bestCost = cost(best);
        for (const d of candidates) {
            const c = cost(d);
            if (c < bestCost - 1e-12) {
                best = d;
                bestCost = c;
            }
        }
        chosen.push(best);
        for (const [s, c] of best.classes)
            slack.set(s, slack.get(s) - c);
        candidates = candidates.filter((d) => d !== best);
    }
    chosen.sort((x, y) => x.date - y.date);
    return { skip: chosen, leftOver: slack, outcomes: whatIf(report, chosen.map((d) => d.date)) };
}
/** Classes per subject on a given date (empty if it's not a teaching day). */
export function classesOn(report, date) {
    return report.days.find((d) => d.date === date)?.classes ?? new Map();
}
