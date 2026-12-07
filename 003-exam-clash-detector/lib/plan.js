import { analyze, score } from "./analyze.js";
/** Baskets and core courses as described by the timetable's `group` column. */
export function basketsFromExams(exams, pick = {}) {
    const core = new Set();
    const groups = new Map();
    for (const e of exams) {
        if (!e.group)
            core.add(e.code);
        else {
            if (!groups.has(e.group))
                groups.set(e.group, new Set());
            groups.get(e.group).add(e.code);
        }
    }
    const baskets = [...groups].map(([name, set]) => ({ name, options: [...set].sort(), pick: Math.min(pick[name] ?? 1, set.size) }));
    return { core: [...core].sort(), baskets };
}
function binom(n, k) {
    if (k < 0 || k > n)
        return 0;
    let r = 1;
    for (let i = 1; i <= k; i++)
        r = (r * (n - k + i)) / i;
    return Math.round(r);
}
function* subsets(items, k, from = 0, acc = []) {
    if (acc.length === k) {
        yield [...acc];
        return;
    }
    for (let i = from; i <= items.length - (k - acc.length); i++) {
        acc.push(items[i]);
        yield* subsets(items, k, i + 1, acc);
        acc.pop();
    }
}
function* product(lists, i = 0, acc = []) {
    if (i === lists.length) {
        yield acc;
        return;
    }
    for (const s of lists[i]())
        yield* product(lists, i + 1, [...acc, ...s]);
}
export function plan(exams, core, baskets, opts = {}) {
    const top = opts.top ?? 5;
    const maxCombos = opts.maxCombos ?? 20000;
    for (const b of baskets) {
        if (b.pick < 0 || b.pick > b.options.length)
            throw new Error(`Basket "${b.name}" has ${b.options.length} option(s); can't pick ${b.pick}.`);
    }
    const total = baskets.reduce((n, b) => n * binom(b.options.length, b.pick), 1);
    const plans = [];
    let checked = 0, clashFree = 0;
    const gens = baskets.map((b) => () => subsets(b.options, b.pick));
    for (const chosen of product(gens)) {
        if (checked >= maxCombos)
            break;
        checked++;
        const codes = [...new Set([...core, ...chosen])];
        const report = analyze(exams, codes, opts);
        if (!report.clashes.length)
            clashFree++;
        const s = score(report);
        // keep a small sorted list of the best plans
        if (plans.length < top || s < plans[plans.length - 1].score) {
            plans.push({ codes: chosen, report, score: s });
            plans.sort((x, y) => x.score - y.score || x.codes.join().localeCompare(y.codes.join()));
            if (plans.length > top)
                plans.pop();
        }
    }
    return { plans, total, checked, clashFree };
}
