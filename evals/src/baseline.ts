import { z } from "zod";
import type { EvalReport } from "./types.js";

// evals/<route>/baseline.json: the last accepted live result (ADR-0013).
export const Baseline = z
  .object({
    passed: z.number().int().min(0),
    total: z.number().int().min(1),
    model: z.string().min(1),
    promptVersion: z.number().int().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    // The accepted run's tokens and cost (NS-362), written by --update-baseline. Optional, so a
    // baseline from before them still reads; a route's cost gate starts once it is re-baselined.
    inputTokens: z.number().int().min(0).optional(),
    outputTokens: z.number().int().min(0).optional(),
    // null when a call's model had no known price.
    costUsd: z.number().min(0).nullable().optional(),
  })
  .strict();
export type Baseline = z.infer<typeof Baseline>;

// The eval gate: fewer passes than the baseline fails, and so does a changed case count
// (the old baseline no longer describes these cases).
export function compareToBaseline(
  report: EvalReport,
  baseline: Baseline,
): { pass: boolean; line: string } {
  const head = `${report.route}: ${report.passed}/${report.total} passed, baseline ${baseline.passed}/${baseline.total}`;
  if (report.total !== baseline.total) {
    return { pass: false, line: `${head}: CASE COUNT CHANGED, re-baseline with --live` };
  }
  if (report.passed < baseline.passed) {
    return { pass: false, line: `${head}: BELOW BASELINE` };
  }
  const rise = costRise(report, baseline);
  if (rise !== null) return { pass: false, line: `${head}: ${rise}` };
  return { pass: true, line: `${head}: ok` };
}

// How far a route's tokens or cost may rise above its baseline before the gate fails (NS-362):
// room for a reworded prompt, not for one that quietly doubles what a route costs.
export const COST_RISE_LIMIT = 0.25;

// The limit is rounded to the 1e-8 steps costs are summed in (`roundUsd`), so a run exactly at it
// passes: 0.0012 × 1.25 is 0.0014999999999999998 in floating point.
const over = (now: number, then: number) =>
  now > Math.round(then * (1 + COST_RISE_LIMIT) * 1e8) / 1e8;
const howMuch = (now: number, then: number) =>
  then === 0 ? "from none" : `${Math.round(((now - then) / then) * 100)}% over the baseline`;

// What rose too far, in words, or null. Only what the baseline holds is checked, a drop never
// fails, and an unknown cost (a model with no price) is never failed on cost.
function costRise(report: EvalReport, baseline: Baseline): string | null {
  if (baseline.inputTokens !== undefined && baseline.outputTokens !== undefined) {
    const now = report.inputTokens + report.outputTokens;
    const then = baseline.inputTokens + baseline.outputTokens;
    if (over(now, then)) return `TOKENS UP ${howMuch(now, then)} (${then} to ${now})`;
  }
  if (typeof baseline.costUsd === "number" && report.costUsd !== null) {
    const now = report.costUsd;
    const then = baseline.costUsd;
    if (over(now, then)) return `COST UP ${howMuch(now, then)} ($${then} to $${now})`;
  }
  return null;
}
