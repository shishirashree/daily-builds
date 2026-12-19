// Plain-language sentences and the terminal report. The web page reuses advice().

import { prettyDate } from "./dates.js";
import { DayPlan, Outcome, Report, SubjectReport } from "./planner.js";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "es"}`;
export const fmtPct = (p: number) => `${(Math.floor(p * 10 + 1e-9) / 10).toFixed(1)}%`;

/** One sentence telling the student what to do about this subject. */
export function advice(s: SubjectReport, condonation: number | null): string {
  switch (s.status) {
    case "safe":
      return `You can miss ${plural(s.canMiss, "class")} of the ${s.remaining} left and still finish at or above ${s.target}%.`;
    case "tight":
      return s.canMiss === 0
        ? `No room left: miss even one of the ${s.remaining} remaining classes and you finish below ${s.target}%.`
        : `Only ${plural(s.canMiss, "class")} of slack in the ${s.remaining} left — save it for sick days.`;
    case "recover": {
      const when = s.backOnTrack !== null ? `, back to ${s.target}% on ${prettyDate(s.backOnTrack)}` : "";
      const after = s.canMiss > 0 ? ` After that you can miss ${s.canMiss} over the rest of term.` : ` Then attend every class to the end of term.`;
      return `Below ${s.target}%. Attend the next ${plural(s.mustAttend, "class")} without a break${when}.${after}`;
    }
    case "condonation":
      return `Can't reach ${s.target}% even with full attendance (best: ${fmtPct(s.bestFinal)}), but that is above the ${condonation}% condonation floor — attend everything and get medical/condonation paperwork in early.`;
    case "lost":
      return `Can't reach ${s.target}% this term: even attending all ${s.remaining} remaining classes ends at ${fmtPct(s.bestFinal)}. Talk to your mentor/HOD about condonation or detention rules now.`;
  }
}

const LABEL: Record<SubjectReport["status"], string> = {
  safe: "SAFE",
  tight: "TIGHT",
  recover: "RECOVER",
  condonation: "CONDONE",
  lost: "SHORT",
};

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}
function padL(s: string, n: number): string {
  return s.length >= n ? s : " ".repeat(n - s.length) + s;
}

export function formatReport(report: Report): string {
  const sem = report.semester;
  const w = Math.max(7, ...report.subjects.map((s) => s.name.length));
  const out: string[] = [];
  out.push(`Attendance as of ${prettyDate(sem.asOf)} · term ends ${prettyDate(sem.lastDay)} · ${report.days.length} teaching days left`);
  out.push("");
  out.push(`${pad("Subject", w)}  ${padL("Now", 11)}  ${padL("%", 6)}  ${padL("Left", 4)}  ${padL("Can miss", 8)}  ${padL("Best", 6)}  Status`);
  for (const s of report.subjects) {
    out.push(
      `${pad(s.name, w)}  ${padL(`${s.attended}/${s.held}`, 11)}  ${padL(fmtPct(s.percent), 6)}  ${padL(String(s.remaining), 4)}  ${padL(s.status === "lost" || s.status === "condonation" ? `${s.shortBy}` : String(s.canMiss), 8)}  ${padL(fmtPct(s.bestFinal), 6)}  ${LABEL[s.status]}`,
    );
  }
  out.push("");
  for (const s of report.subjects) out.push(`• ${s.name}: ${advice(s, sem.condonation)}`);
  return out.join("\n");
}

export function formatOutcomes(outcomes: Outcome[]): string {
  const w = Math.max(7, ...outcomes.map((o) => o.name.length));
  return outcomes
    .map((o) => `${pad(o.name, w)}  misses ${padL(String(o.missed), 2)}  → ends at ${padL(fmtPct(o.finalPercent), 6)}  ${o.ok ? "ok" : `BELOW ${o.target}%`}`)
    .join("\n");
}

export function formatPlan(report: Report, plan: DayPlan): string {
  const reserve = report.semester.reserve;
  const out: string[] = [];
  if (!plan.skip.length) {
    out.push(`No whole day can be taken off without some subject finishing below target${reserve ? ` (keeping ${reserve} spare per subject)` : ""}.`);
    return out.join("\n");
  }
  out.push(`Whole days you can take off (${plan.skip.length})${reserve ? `, still keeping ${reserve} spare class${reserve === 1 ? "" : "es"} per subject` : ""}:`);
  for (const d of plan.skip) {
    const what = [...d.classes].map(([s, c]) => (c > 1 ? `${s} ×${c}` : s)).join(", ");
    out.push(`  ${pad(prettyDate(d.date), 11)} ${what}`);
  }
  out.push("");
  out.push("End of term if you take exactly those days off and attend the rest:");
  out.push(formatOutcomes(plan.outcomes));
  return out.join("\n");
}
