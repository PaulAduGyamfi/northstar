import {
  ASHBY_HOST,
  type CallOutcome,
  PROFILE_RULE_NAME,
  PROFILE_SEND_SWITCH,
  profileSiteOf,
  profileSiteSwitch,
} from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import type { ApplyPorts, ApplyStep } from "./ports.js";

// The Apply Gateway's shared steps (NS-120; split out of submit.ts in NS-316 slice 6 so the
// deterministic and generic paths use one copy): the browser's time limits, the not-approved
// error, and the withdrawal of an approval whose package changed.

// Thrown when the Gate doesn't verify the decision id for exactly this package. `reason` is the
// Gate's refusal kind (NotFound, Rejected, Undone, UndoWindowOpen, SubjectMismatch, ContentChanged,
// Withdrawn). On ContentChanged the gateway has already asked the Gate to withdraw (NS-211).
export class NotApprovedError extends Error {
  // When to call again (NS-234): set only when a ContentChanged withdrawal was refused because the
  // approval's undo window is still open, to the window's end. A private field behind a getter, so
  // the error's own fields (and equality on it) stay `reason` and the message.
  readonly #retryAt: Date | null;
  constructor(
    readonly reason: string,
    retryAt: Date | null = null,
  ) {
    super(`not approved: ${reason}`);
    this.name = "NotApprovedError";
    this.#retryAt = retryAt;
  }
  get retryAt(): Date | null {
    return this.#retryAt;
  }
}

// NS-552 (ADR-0093): the built-in "Your profile only" rule's decision is checked again at the
// moment of acting. Its site comes from the loaded package only, never the caller: a site the rule
// may never send on refuses the decision. Otherwise its answer is the switches `admit` must find on,
// the rule's own and the site's (off until Paul turns it on), so pausing either holds the send back
// with nothing claimed. Any other decision (Paul's, or his own saved rule's) asks nothing more.
export function profileRuleSwitches(
  verified: { decidedBy: string; ruleName?: string | null },
  ats: string,
  applyUrl: string,
): readonly string[] {
  if (verified.decidedBy !== "policy" || verified.ruleName !== PROFILE_RULE_NAME) return [];
  const site = profileSiteOf(ats, applyUrl);
  if (site === null) throw new NotApprovedError("PolicyNotAllowed");
  return [PROFILE_SEND_SWITCH, profileSiteSwitch(site)];
}

// Time limits around each browser step (.claude/rules/gateways.md). Together they stay well under
// CLAIM_STALE_AFTER_MS, so a claim older than that can only belong to a run that died.
export const OPEN_TIMEOUT_MS = 60_000;
// Ashby's application page can take a minute or more to render its form (NS-462: recorded
// between 5 s and 61 s on the same postings), so its open has its own, longer limit. It still
// ends well inside the general filler's run budget and the producer's 4-minute activity.
export const ASHBY_OPEN_TIMEOUT_MS = 150_000;

// The open limit for an apply URL: Ashby's own page gets its longer one, every other page the
// usual limit. A URL that doesn't parse gets the usual limit (the host checks refuse it anyway).
export function openTimeoutFor(applyUrl: string): number {
  try {
    return new URL(applyUrl).hostname === ASHBY_HOST ? ASHBY_OPEN_TIMEOUT_MS : OPEN_TIMEOUT_MS;
  } catch {
    return OPEN_TIMEOUT_MS;
  }
}
export const SUBMIT_TIMEOUT_MS = 5 * 60_000;
export const CLOSE_TIMEOUT_MS = 30_000;

// Withdraws the approval behind a decision whose package changed, by proving the new content's
// hash to the Gate. Nothing is claimed yet, so no ledger row: a needs_human row here would make
// the resubmission under the new approval replay as needs_human forever. The visible item is the
// Gate's approval.withdrawn feed line and the NotApprovedError the caller still gets. A refusal
// (not found, not approved, undo window open, already closed) is recorded on the span. For an
// open undo window it also returns the window's end (NS-234): the approval is still Paul's to undo
// until then, so the caller comes back after it and the withdrawal goes through.
export async function withdrawChanged(
  ports: ApplyPorts,
  input: {
    candidateId: Parameters<ApplyPorts["requestOfDecision"]>[0]["candidateId"];
    decisionId: string;
  },
  newContentSha256: string,
  span: Span,
): Promise<Date | null> {
  const found = await ports.requestOfDecision({
    candidateId: input.candidateId,
    decisionId: input.decisionId,
  });
  if (!found.ok) {
    span.setAttribute("northstar.apply.withdraw", found.error.kind);
    return null;
  }
  const withdrawn = await ports.withdrawApproval({
    candidateId: input.candidateId,
    requestId: found.value.requestId,
    by: "gateway",
    newContentSha256,
  });
  span.setAttribute("northstar.apply.withdraw", withdrawn.ok ? "withdrawn" : withdrawn.error.kind);
  return !withdrawn.ok && withdrawn.error.kind === "UndoWindowOpen"
    ? withdrawn.error.effectiveAt
    : null;
}

export class StepTimeout extends Error {}

// The press couldn't be recorded (NS-389): nothing is pressed, and the run hands off as a driver
// error before the click.
export class PressNotRecorded extends Error {}

// Records that this claim presses submit, before the click (NS-389), so the press counts toward
// the daily cap and the gap whatever happens next. A refusal or a throw stops the press.
export function pressRecorder(
  ports: Pick<ApplyPorts, "recordSubmitPressed">,
  candidateId: Parameters<ApplyPorts["recordSubmitPressed"]>[0],
  submissionId: string,
  phase: "account" | "submit" = "submit",
): () => Promise<void> {
  return async () => {
    const pressed = await ports.recordSubmitPressed(candidateId, submissionId, phase);
    if (!pressed.ok) throw new PressNotRecorded(pressed.error.kind);
  };
}
export const OK: CallOutcome = { ok: true };

// A fill-only run's stop (NS-459): thrown where a submission would record its press, right before
// the click. Every driver calls its `beforeClick` after every value is typed and read back and
// before it clicks, so a throw there means the button is never pressed.
export class FillOnlyStop extends Error {
  constructor() {
    super("fill-only: stopped before the press");
    this.name = "FillOnlyStop";
  }
}

// The press a fill-only run hands the drive: it always throws, so it can never let a click happen.
export async function fillOnlyPress(): Promise<never> {
  throw new FillOnlyStop();
}

// A driver error's cause, for a fill-only run's report: our own DriverError's text (fixed words
// and locators, never a value), else the error's class only. Never a browser library's message,
// which can quote typed values.
export function causeOf(error: unknown): string {
  if (error instanceof Error && error.name === "DriverError") return error.message.slice(0, 200);
  return error instanceof Error ? error.name : "UnknownError";
}

// Rejects when the step takes longer than ms; the timer never outlives the step.
export async function within<T>(ms: number, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StepTimeout()), ms);
  });
  try {
    return await Promise.race([step, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// The `onStep` hook, made safe: it may only report. A missing hook is a no-op, and one that throws
// never changes the submission (the worker's heartbeat is a convenience, never a decision).
export function stepReporter(hook: ((s: ApplyStep) => void) | undefined): (s: ApplyStep) => void {
  return (s) => {
    try {
      hook?.(s);
    } catch {
      // Ignored on purpose: see above.
    }
  };
}

export async function closeQuietly(driver: { close(): Promise<void> }): Promise<void> {
  try {
    await within(CLOSE_TIMEOUT_MS, driver.close());
  } catch {
    // A browser that won't close is the worker pool's problem (recycled, ADR-0007), not this
    // submission's: its outcome is already recorded.
  }
}
