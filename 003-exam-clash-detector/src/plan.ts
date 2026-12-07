// Elective planner: given the compulsory courses and baskets of electives
// ("pick 1 from Professional Elective II"), try every combination and rank them
// by how survivable the resulting exam timetable is.
import { Exam } from "./parse.js";
import { analyze, score, Report, AnalyzeOptions } from "./analyze.js";

export interface Basket { name: string; options: string[]; pick: number }

export interface Plan { codes: string[]; report: Report; score: number }

export interface PlanResult {
  plans: Plan[];          // best first
  total: number;          // how many combinations exist
  checked: number;        // how many were evaluated (capped by maxCombos)
  clashFree: number;      // how many evaluated combinations had no clash
}

/** Baskets and core courses as described by the timetable's `group` column. */
export function basketsFromExams(exams: Exam[], pick: Record<string, number> = {}): { core: string[]; baskets: Basket[] } {
  const core = new Set<string>();
  const groups = new Map<string, Set<string>>();
  for (const e of exams) {
    if (!e.group) core.add(e.code);
    else {
      if (!groups.has(e.group)) groups.set(e.group, new Set());
      groups.get(e.group)!.add(e.code);
    }
  }
  const baskets = [...groups].map(([name, set]) => ({ name, options: [...set].sort(), pick: Math.min(pick[name] ?? 1, set.size) }));
  return { core: [...core].sort(), baskets };
}

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

function* subsets(items: string[], k: number, from = 0, acc: string[] = []): Generator<string[]> {
  if (acc.length === k) { yield [...acc]; return; }
  for (let i = from; i <= items.length - (k - acc.length); i++) {
    acc.push(items[i]);
    yield* subsets(items, k, i + 1, acc);
    acc.pop();
  }
}

function* product(lists: (() => Generator<string[]>)[], i = 0, acc: string[] = []): Generator<string[]> {
  if (i === lists.length) { yield acc; return; }
  for (const s of lists[i]()) yield* product(lists, i + 1, [...acc, ...s]);
}

export interface PlanOptions extends AnalyzeOptions {
  top?: number;        // how many plans to return; default 5
  maxCombos?: number;  // safety cap on combinations evaluated; default 20000
}

export function plan(exams: Exam[], core: string[], baskets: Basket[], opts: PlanOptions = {}): PlanResult {
  const top = opts.top ?? 5;
  const maxCombos = opts.maxCombos ?? 20000;
  for (const b of baskets) {
    if (b.pick < 0 || b.pick > b.options.length) throw new Error(`Basket "${b.name}" has ${b.options.length} option(s); can't pick ${b.pick}.`);
  }
  const total = baskets.reduce((n, b) => n * binom(b.options.length, b.pick), 1);
  const plans: Plan[] = [];
  let checked = 0, clashFree = 0;
  const gens = baskets.map((b) => () => subsets(b.options, b.pick));
  for (const chosen of product(gens)) {
    if (checked >= maxCombos) break;
    checked++;
    const codes = [...new Set([...core, ...chosen])];
    const report = analyze(exams, codes, opts);
    if (!report.clashes.length) clashFree++;
    const s = score(report);
    // keep a small sorted list of the best plans
    if (plans.length < top || s < plans[plans.length - 1].score) {
      plans.push({ codes: chosen, report, score: s });
      plans.sort((x, y) => x.score - y.score || x.codes.join().localeCompare(y.codes.join()));
      if (plans.length > top) plans.pop();
    }
  }
  return { plans, total, checked, clashFree };
}
