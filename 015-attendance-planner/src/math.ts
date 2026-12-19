// The attendance arithmetic, done in whole classes so the answers are exact.
// a = classes attended, h = classes held, t = target percentage (e.g. 75).
//
// Percentages are compared as a*100 >= t*h rather than a/h >= t/100, so
// 75% of 4 classes is exactly 3, never 2.9999999.

const EPS = 1e-9;

export function percent(attended: number, held: number): number {
  return held === 0 ? 100 : (attended * 100) / held;
}

export function meetsTarget(attended: number, held: number, target: number): boolean {
  return attended * 100 + EPS >= target * held;
}

/**
 * How many classes in a row you could miss right now and still be at or
 * above the target. (Ignores the rest of the term.)
 */
export function canMissNow(attended: number, held: number, target: number): number {
  if (target <= 0) return Infinity;
  return Math.max(0, Math.floor((attended * 100 - target * held) / target + EPS));
}

/**
 * How many classes in a row you must attend, from now, to climb back to the
 * target. 0 if already there; Infinity if the target is 100% and you have
 * missed any class.
 */
export function mustAttendNow(attended: number, held: number, target: number): number {
  if (meetsTarget(attended, held, target)) return 0;
  if (target >= 100) return Infinity;
  return Math.ceil((target * held - attended * 100) / (100 - target) - EPS);
}

/**
 * Of the `remaining` classes still to be held this term, how many can you
 * miss and still end the term at or above the target? Negative means even
 * perfect attendance from now on is not enough, by that many classes.
 * (Can exceed `remaining` when you have slack to spare; callers cap it.)
 */
export function termBudget(attended: number, held: number, remaining: number, target: number): number {
  const a = attended + remaining;
  const h = held + remaining;
  return Math.floor((a * 100 - target * h) / 100 + EPS);
}

/** Final percentage if you attend all remaining classes except `missed`. */
export function finalPercent(attended: number, held: number, remaining: number, missed = 0): number {
  return percent(attended + remaining - missed, held + remaining);
}
