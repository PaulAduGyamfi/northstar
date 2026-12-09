import { type CandidateId, keptScreenshot, type SubmissionTrace } from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import type { ApplyPorts } from "./ports.js";
import { within } from "./steps.js";

// What the browser saw when a submission stopped (NS-358): the steps reached and the last page's
// screenshot. The screenshot of a filled form shows Paul's own values, so it goes only to the local
// database through the `recordDiagnostic` port: never into a span, log, event or error.

export type Diagnostic = { trace: SubmissionTrace; screenshotPng: Uint8Array | null };

// How long a screenshot may take before the step trace is kept without one.
export const SCREENSHOT_TIMEOUT_MS = 10_000;

// The page as it looks now, before the browser closes: a PNG within the limit, else null. Never
// throws: a driver without screenshots, one that fails or one that runs out of time gives null.
export async function lastScreenshot(driver: {
  screenshot?(): Promise<Uint8Array | null>;
}): Promise<Uint8Array | null> {
  if (driver.screenshot === undefined) return null;
  try {
    return keptScreenshot(await within(SCREENSHOT_TIMEOUT_MS, driver.screenshot()));
  } catch {
    return null;
  }
}

// Stores the diagnostic after the ending was recorded. Best effort: the ending stands whatever
// happens here, and the span says only how it went (stored, trace_only, skipped, failed) and the
// error's class, never the trace or a byte of the screenshot.
export async function keepDiagnostic(
  ports: Pick<ApplyPorts, "recordDiagnostic">,
  candidateId: CandidateId,
  submissionId: string,
  diagnostic: Diagnostic,
  span: Span,
): Promise<void> {
  if (ports.recordDiagnostic === undefined) {
    span.setAttribute("northstar.apply.diagnostic", "skipped");
    return;
  }
  try {
    const kept = await ports.recordDiagnostic(candidateId, submissionId, diagnostic);
    if (!kept.ok) {
      // A refusal (the ending isn't the trace's, say) is the write path's own code.
      span.setAttribute("northstar.apply.diagnostic", "failed");
      span.setAttribute("northstar.apply.diagnostic_error", kept.error.kind);
      return;
    }
    span.setAttribute(
      "northstar.apply.diagnostic",
      diagnostic.screenshotPng === null ? "trace_only" : "stored",
    );
  } catch (error) {
    span.setAttribute("northstar.apply.diagnostic", "failed");
    const name = error instanceof Error ? error.name : "unknown";
    span.setAttribute(
      "northstar.apply.diagnostic_error",
      /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "unknown",
    );
  }
}
