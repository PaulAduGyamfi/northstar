import type { SubmitRefusal } from "@northstar/gateways";

// Plain data passed between the submission workflow and its activity. Type-only imports (erased
// before bundling): workflow code runs in Temporal's deterministic sandbox, and these values
// cross it as JSON.

// Every refusal the workflow can see: the gateway's own kinds, plus the Gate's undo window.
export type RefusalKind = SubmitRefusal["kind"] | "UndoWindowOpen";

// What one call to the Apply Gateway came to. `refused` carries the refusal's kind and, for a
// dated refusal, how long to wait (worked out by the activity, so the workflow reads no clock).
export type SubmitStep =
  | {
      kind: "done";
      outcome: "submitted" | "needs_human";
      submissionId: string;
      // The needs_human reason code, or null when submitted.
      reason: string | null;
      replayed: boolean;
    }
  | { kind: "refused"; refusal: RefusalKind; waitMs: number | null };

// How a submission workflow ended.
export type SubmissionResult =
  | {
      kind: "submitted" | "needs_human";
      submissionId: string;
      reason: string | null;
      replayed: boolean;
    }
  // The gateway refused for good (invalid package, changed file, duplicate requisition...).
  | { kind: "refused"; refusal: RefusalKind }
  // Still held back after MAX_WAITS tries: stop rather than loop forever.
  | { kind: "gave_up"; refusal: RefusalKind }
  // The Gate didn't verify the decision id when the gateway acted.
  | { kind: "not_approved"; reason: string }
  // Paul (or a gateway) withdrew the request before it was approved.
  | { kind: "withdrawn" }
  // No browser pool picked the approved round up within its start limit (NS-384): sending is off.
  | { kind: "not_started" };

// Error type of the activity failure for a decision the Gate didn't verify. Not retryable: the
// same decision id would be refused again.
export const NOT_APPROVED = "NotApproved";

// The Gate's refusal kind for an approval still inside its undo window: wait, then try again.
export const UNDO_WINDOW_OPEN = "UndoWindowOpen";

// Attempts a sweep pass gets before it becomes a dead letter (NS-220).
export const SWEEP_ATTEMPTS = 3;

// Attempts a relay pass gets before it becomes a dead letter (NS-213 slice 2).
export const RELAY_ATTEMPTS = 3;
// Attempts a pass of the handoff notifier gets (NS-193 slice 3) before its dead letter.
export const NOTIFY_ATTEMPTS = 3;

// Attempts the submitApplication activity gets before the workflow fails (and, since NS-226,
// records an activity_failed dead letter).
export const SUBMIT_ATTEMPTS = 5;

// Attempts a pass of the job pipeline's starter gets (NS-280 slice 3) before its dead letter.
export const STARTER_ATTEMPTS = 3;

// Attempts a pass of the board poll gets (NS-294) before its dead letter.
export const BOARD_POLL_ATTEMPTS = 3;
// The daily discovery pass's attempts (NS-382), as the board poll's: then one dead letter a run.
export const DISCOVERY_SEED_ATTEMPTS = 3;
// The hourly posting liveness pass's attempts (#794 item 31): then one dead letter a pass.
export const POSTING_CHECK_ATTEMPTS = 3;
// The job-data provider's poll pass (NS-527), as the posting check's: then one letter a pass.
export const PROVIDER_POLL_ATTEMPTS = 3;

// Attempts a pass of the Gmail or Calendar reads gets (NS-320 slice 3) before its dead letter.
export const GOOGLE_READS_ATTEMPTS = 3;
// A pass of the writes with the stored write grant (NS-415 slice 3): tries before its letter.
export const GOOGLE_WRITES_ATTEMPTS = 3;

// The ApplicationFailure type of a permanent error (NS-357, src/permanent.ts): an upstream answer
// that won't change on a retry. Here, in plain code, so workflows can list it as non-retryable.
export const PERMANENT = "PermanentFailure";

// Attempts a pass of the prep planning loop gets (NS-355 slice 2) before its dead letter.
export const PREP_PLAN_ATTEMPTS = 3;
