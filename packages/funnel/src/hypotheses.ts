import type { FunnelRecord } from "./records.js";
import { MIN_SAMPLE, type Report, type StepKey, stepKey } from "./report.js";

// The hypothesis board (DX-004): each of 13-search-diagnostics' hypotheses gets a status, the
// evidence in numbers, and the next test. Plain rules, stated thresholds, no model. A hypothesis
// the data can't test yet says what data it needs. (The doc defines no H7.)

export type Status = "supported" | "weakened" | "untested";
// The evidence as codes and counts (NS-509), for a page that words it itself: the CLI's `evidence`
// string carries the same facts in its own wording.
export type Basis =
  | { kind: "needs"; data: "posting_dates" | "fit_scores" | "gap_test" | "market" }
  | { kind: "fast_rejections"; fast: number; timed: number }
  | { kind: "cold"; cold: number; known: number }
  | { kind: "steps"; steps: StepKey[]; verdict: "leakiest" | "at_baseline" | "unclear" }
  | { kind: "facts"; mismatches: number | null };
export type Hypothesis = {
  id: string;
  title: string;
  status: Status;
  evidence: string;
  basis: Basis;
  next: string;
};

// Share of timed rejections under 24 h at which knockout filters become the likely cause.
export const FAST_REJECTION_SHARE = 0.3;
// Share of cold applications at which "almost all cold" holds.
export const COLD_SHARE = 0.85;

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function judgeHypotheses(
  report: Report,
  records: readonly FunnelRecord[],
  factsCheck: { mismatches: number } | null,
): Hypothesis[] {
  const l = report.latency;
  const timed = l.lt24h + l.d1to7 + l.gt7d;
  type Judged = Pick<Hypothesis, "status" | "evidence" | "basis">;
  const fastBasis: Basis = { kind: "fast_rejections", fast: l.lt24h, timed };
  const fast: Judged =
    timed < MIN_SAMPLE
      ? {
          status: "untested",
          evidence: `${timed} timed rejections; needs ${MIN_SAMPLE}`,
          basis: fastBasis,
        }
      : {
          status: (report.fastShare ?? 0) >= FAST_REJECTION_SHARE ? "supported" : "weakened",
          evidence: `${l.lt24h} of ${timed} rejections (${pct(report.fastShare ?? 0)}) came within 24 h`,
          basis: fastBasis,
        };

  const withChannel = records.filter((r) => r.channel !== null);
  const cold = withChannel.filter((r) => r.channel === "cold").length;
  const coldBasis: Basis = { kind: "cold", cold, known: withChannel.length };
  const channel: Judged =
    withChannel.length < MIN_SAMPLE
      ? {
          status: "untested",
          evidence: `${withChannel.length} applications with a known channel; needs ${MIN_SAMPLE} (add a channel column to your tracker)`,
          basis: coldBasis,
        }
      : {
          status: cold / withChannel.length >= COLD_SHARE ? "supported" : "weakened",
          evidence: `${cold} of ${withChannel.length} (${pct(cold / withChannel.length)}) were cold applications`,
          basis: coldBasis,
        };

  // A step-level hypothesis: supported when that step is the leakiest, weakened when every step it
  // covers has enough data and none is below baseline, untested otherwise.
  const byStep = (froms: string[]): Judged => {
    const steps = report.steps.filter((s) => froms.includes(s.from));
    const names = steps.map((s) => `${s.from} → ${s.to}`).join(", ");
    const keys = steps.map(stepKey);
    if (report.leakiest && froms.includes(report.leakiest.from)) {
      return {
        status: "supported",
        evidence: `${names}: the leakiest step, below its assumed baseline`,
        basis: { kind: "steps", steps: keys, verdict: "leakiest" },
      };
    }
    if (steps.every((s) => s.status === "ok")) {
      return {
        status: "weakened",
        evidence: `${names}: at or above the assumed baseline`,
        basis: { kind: "steps", steps: keys, verdict: "at_baseline" },
      };
    }
    return {
      status: "untested",
      evidence: `${names}: not enough data or not the leakiest step`,
      basis: { kind: "steps", steps: keys, verdict: "unclear" },
    };
  };

  const facts: Judged =
    factsCheck === null
      ? {
          status: "untested",
          evidence: "the employment-facts check has never run",
          basis: { kind: "facts", mismatches: null },
        }
      : factsCheck.mismatches > 0
        ? {
            status: "supported",
            evidence: `${factsCheck.mismatches} mismatch(es) in the last facts check`,
            basis: { kind: "facts", mismatches: factsCheck.mismatches },
          }
        : {
            status: "weakened",
            evidence: "the last facts check found no mismatch",
            basis: { kind: "facts", mismatches: 0 },
          };

  const untested = (evidence: string, data: Extract<Basis, { kind: "needs" }>["data"]): Judged => ({
    status: "untested",
    evidence,
    basis: { kind: "needs", data },
  });
  return [
    {
      id: "H1",
      title: "Timing",
      ...untested("needs posting dates, which arrive with ATS polling (NS-115)", "posting_dates"),
      next: "Apply within a day of posting and compare response rates by time-to-apply.",
    },
    {
      id: "H2",
      title: "ATS / keywords",
      ...fast,
      next: "Check resume parsing and the job's keywords (TLR-004) on the fast-rejected roles.",
    },
    {
      id: "H3",
      title: "Targeting / level",
      ...untested(
        "needs fit scores per application, which arrive with fit scoring (NS-116)",
        "fit_scores",
      ),
      next: "Compare response rates by fit band and level.",
    },
    {
      id: "H4",
      title: "Positioning",
      ...byStep(["responded"]),
      next: "Rehearse the screen pitch and check comp expectations against posted ranges.",
    },
    {
      id: "H5",
      title: "Gap signal",
      ...untested("needs a gap-narrative variant test (DX-006)", "gap_test"),
      next: "Add the gap-to-proof section (DX-010) and compare response rates.",
    },
    {
      id: "H6",
      title: "Channel",
      ...channel,
      next: "Shift part of the weekly effort to referrals and outreach (DX-013).",
    },
    {
      id: "H8",
      title: "Interview performance",
      ...byStep(["screen", "technical"]),
      next: "Ask for feedback after technical rounds and plan practice on the weak areas.",
    },
    {
      id: "H9",
      title: "Market",
      ...untested("a market-wide question your own funnel can't settle", "market"),
      next: "Target companies where your background is a moat (DX-012).",
    },
    {
      id: "H10",
      title: "Constraints",
      ...fast,
      next: "Check location, remote and work-authorization answers on the fast-rejected roles.",
    },
    {
      id: "H11",
      title: "Inconsistency",
      ...facts,
      next: "Run `profile facts check` and fix every mismatch it lists (NS-112).",
    },
  ];
}

// Cheapest, most certain fixes first.
const DIAGNOSIS_ORDER = ["H11", "H2", "H10", "H4", "H8", "H6"];

// The top diagnosis as codes (NS-509), by summarize's own rule: the first supported hypothesis in
// DIAGNOSIS_ORDER, else the leakiest step with its cause unclear, else none.
export type Diagnosis =
  | { kind: "hypothesis"; id: string }
  | { kind: "step"; step: StepKey }
  | { kind: "none" };
export function diagnose(board: readonly Hypothesis[], report: Report): Diagnosis {
  const top = topSupported(board);
  if (top) return { kind: "hypothesis", id: top.id };
  if (report.leakiest) return { kind: "step", step: stepKey(report.leakiest) };
  return { kind: "none" };
}
const topSupported = (board: readonly Hypothesis[]) =>
  DIAGNOSIS_ORDER.map((id) => board.find((h) => h.id === id && h.status === "supported")).find(
    (h) => h !== undefined,
  );

// The plain-language summary on top of the board (DX-004).
export function summarize(board: readonly Hypothesis[], report: Report): string {
  const top = topSupported(board);
  if (top) {
    return `Most likely problem: ${top.title} (${top.id}). Here's why: ${top.evidence}. Next: ${top.next}`;
  }
  if (report.leakiest) {
    return `Most likely problem: the ${report.leakiest.from} → ${report.leakiest.to} step, cause not clear yet. Next: gather the data the untested hypotheses below need.`;
  }
  return "Not enough data yet to name a problem. Next: run `funnel backfill` and `funnel import` with your tracker.";
}
