import { z } from "zod";
import { NEEDS_HUMAN_REASONS } from "./apply-package.js";

// What the browser saw when a submission stopped (NS-358, APPLY-006): the steps it reached and
// how each ended, with the ending's reason code. Fixed codes only: never a typed value, label,
// URL or page text, so the trace can be stored and shown without leaking anything the form held.

// The browser steps a submission walks through, in order.
export const DIAGNOSTIC_STEPS = ["open", "fill", "submit", "close"] as const;
export type DiagnosticStep = (typeof DIAGNOSTIC_STEPS)[number];

// How a step ended: it finished, the page showed a challenge or another form, it ran out of time,
// or the driver failed (an error, a page that left its host).
export const DIAGNOSTIC_OUTCOMES = [
  "done",
  "challenge",
  "changed",
  "timed_out",
  "failed",
  // Post-click evidence only, neither means that another submission is safe.
  "validation_failed",
  "unconfirmed",
] as const;
export type DiagnosticOutcome = (typeof DIAGNOSTIC_OUTCOMES)[number];

// At most this many steps a trace: each step runs once, and a close can follow any of them.
export const MAX_TRACE_STEPS = 8;

// The largest screenshot kept: the stored-file limit. A larger one is dropped, never cut.
export const MAX_DIAGNOSTIC_SCREENSHOT_BYTES = 5 * 1024 * 1024;

export const SubmissionTrace = z
  .object({
    reason: z.enum(NEEDS_HUMAN_REASONS),
    steps: z
      .array(
        z.object({ step: z.enum(DIAGNOSTIC_STEPS), outcome: z.enum(DIAGNOSTIC_OUTCOMES) }).strict(),
      )
      .max(MAX_TRACE_STEPS),
  })
  .strict();
export type SubmissionTrace = z.infer<typeof SubmissionTrace>;

// Records the steps of one submission as they happen. `start` names the step now running; `end`
// closes it with its outcome. A step still running when the trace is read (the driver threw
// mid-step) reads as `failed`, so a crash is never shown as a step that finished.
export function traceRecorder() {
  const steps: { step: DiagnosticStep; outcome: DiagnosticOutcome }[] = [];
  let running: DiagnosticStep | null = null;
  return {
    start(step: DiagnosticStep): void {
      if (running !== null) steps.push({ step: running, outcome: "failed" });
      running = step;
    },
    end(outcome: DiagnosticOutcome): void {
      if (running === null) return;
      steps.push({ step: running, outcome });
      running = null;
    },
    // The steps reached so far, for a run that ended without a stop reason (NS-459's fill-only
    // runs): the same steps `read` would give, a running one read as failed.
    steps(): SubmissionTrace["steps"] {
      const all =
        running === null ? steps : [...steps, { step: running, outcome: "failed" as const }];
      return all.slice(-MAX_TRACE_STEPS);
    },
    // The trace for an ending; the steps beyond MAX_TRACE_STEPS are the oldest dropped.
    read(reason: SubmissionTrace["reason"]): SubmissionTrace {
      const all =
        running === null ? steps : [...steps, { step: running, outcome: "failed" as const }];
      return { reason, steps: all.slice(-MAX_TRACE_STEPS) };
    },
  };
}

// The screenshot to keep, or null: a PNG (its signature) within the limit, never cut.
export function keptScreenshot(png: Uint8Array | null): Uint8Array | null {
  if (png === null || png.length === 0 || png.length > MAX_DIAGNOSTIC_SCREENSHOT_BYTES) {
    return null;
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return signature.every((byte, i) => png[i] === byte) ? png : null;
}
