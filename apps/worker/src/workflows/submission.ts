import {
  ActivityFailure,
  type ActivityOptions,
  ApplicationFailure,
  condition,
  defineQuery,
  defineSignal,
  getExternalWorkflowHandle,
  isCancellation,
  patched,
  proxyActivities,
  setHandler,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { ApplyActivities } from "../activities/apply.js";
import type { EndingActivities } from "../activities/ending.js";
import { APPLY_BROWSER_QUEUE, PIPELINE_QUEUE } from "../queues.js";
import { countAfter, decide, isStartTimeout, notApprovedReason, stillWaiting } from "./decide.js";
import { endingLetter, failedAttempts, inputProblem, type SubmissionEnding } from "./ending.js";
import {
  NOTIFY_WORKFLOW_ID,
  notifyWakeSignal,
  SUBMISSION_WAKE_PATCH,
  wakesNotifier,
} from "./notify-wake.js";
import { NOT_APPROVED, SUBMIT_ATTEMPTS, type SubmissionResult } from "./types.js";

// The robustness pass's wording sweep: a status_conflict ending records a letter.
const STATUS_CONFLICT_LETTER_PATCH = "ns-374-status-conflict-letter";

// One application submission as a durable workflow (NS-157, ADR-0001). It waits for the Gate's
// decision as a signal (never polls), then asks the Apply Gateway to submit, waiting on durable
// timers while the gateway says "not now". Deterministic: no clock, randomness or I/O here
// (.claude/rules/worker.md); the gateway call happens in the activity.

// The Gate approved the package: carries the approvalId or policyDecisionId the gateway checks.
export const approvalSignal = defineSignal<[{ decisionId: string }]>("approval");
// The request was withdrawn before approval (Paul, or a changed package).
export const withdrawnSignal = defineSignal("withdrawn");
// True until the run has a decision or a withdrawal (NS-213 slice 2): the decision relay signals
// only a run that still waits, so its repeated passes never grow the run's history. A query
// changes no history, so in-flight runs need no versioning.
export const waitingQuery = defineQuery<boolean>("waiting");

// Ids only (NS-242): Temporal keeps workflow inputs and activity arguments as plain text in its
// history, so the package itself (Paul's contact details and answers) never travels here; the
// activity loads it from storage by the decision and this hash. applicationId also names the dead
// letter of an ending nobody else shows (NS-226).
export type SubmissionInput = { candidateId: string; applicationId: string; packageSha256: string };

// How long an approved round's submit task may wait for the browser pool (NS-384).
const START_LIMIT = "1 hour";

// Kept in step with the gateway: its browser steps take at most OPEN + SUBMIT + CLOSE = 6.5
// minutes, and a claim older than 15 minutes is treated as dead, so 10 minutes sits between.
const SUBMIT_OPTIONS: ActivityOptions = {
  taskQueue: APPLY_BROWSER_QUEUE,
  startToCloseTimeout: "10 minutes",
  // The activity heartbeats through each browser step (NS-225 slice 4); the SDK sends one at most
  // every 0.8 × this (about 96 s), leaving about 24 s of margin. A worker that died mid-step is
  // retried after this instead of the 10 minutes, and the retry finds the gateway's live claim
  // (InProgress, stale only after 15 minutes), which is what stops a second submission: never
  // loosen it, since the old attempt may still be in its browser steps (at most about 6.5 min).
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumInterval: "15 minutes",
    maximumAttempts: SUBMIT_ATTEMPTS,
    nonRetryableErrorTypes: [NOT_APPROVED],
  },
};

const { submitApplication: submitOnce } = proxyActivities<ApplyActivities>(SUBMIT_OPTIONS);

// NS-384: the same call with a limit on how long it may wait for the browser pool to pick it up.
// The pool runs only while sending is on, so with sending off an approved round's task would
// otherwise sit in the queue for good with nothing on screen. Temporal never retries this
// timeout; the run ends as `not_started`, one letter (runSubmission). An hour, not less:
// with one browser at a time, a few rounds queued behind each other must not read as "off".
const { submitApplication: submitWithStartLimit } = proxyActivities<ApplyActivities>({
  ...SUBMIT_OPTIONS,
  scheduleToStartTimeout: START_LIMIT,
});

// The ending's dead letter must land even through a database outage, or the run would end with
// nothing visible: retried until the database is back, at most 5 minutes apart. It runs on
// `pipeline`: database work only, and the browser pool may be down.
const { recordSubmissionEnding } = proxyActivities<EndingActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// Records an ending that only Temporal's history would show (refused, gave_up, not_approved, or
// the activity failing every attempt). Nothing for one already visible elsewhere.
async function recordEnding(
  input: SubmissionInput,
  ending: SubmissionEnding,
  attempts: number,
): Promise<void> {
  const letter = endingLetter(ending, attempts);
  if (letter === null) return;
  // A status_conflict stop recorded nothing before; a run that already passed this point without
  // the letter must replay the same way (the robustness pass's wording sweep).
  if (ending.kind === "needs_human" && !patched(STATUS_CONFLICT_LETTER_PATCH)) return;
  await recordSubmissionEnding({
    candidateId: input.candidateId,
    applicationId: input.applicationId,
    runId: workflowInfo().runId,
    ...letter,
  });
}

// Signals the handoff notifier to run now. Best effort: with notifications off it isn't running,
// and its own interval still pushes the handoff, so a failed signal changes nothing else.
async function wakeNotifier(): Promise<void> {
  try {
    await getExternalWorkflowHandle(NOTIFY_WORKFLOW_ID).signal(notifyWakeSignal);
  } catch (error) {
    if (isCancellation(error)) throw error;
  }
}

export async function submissionWorkflow(input: SubmissionInput): Promise<SubmissionResult> {
  const problem = inputProblem(input);
  if (problem !== null) throw ApplicationFailure.nonRetryable(problem, "InvalidInput");
  const { result, calls } = await runSubmission(input);
  // NS-602: a stop at a person's check wakes the notifier, so Paul's push goes out now.
  if (wakesNotifier(result) && patched(SUBMISSION_WAKE_PATCH)) await wakeNotifier();
  // Every gateway call counts as an attempt.
  await recordEnding(input, result, calls);
  return result;
}

// The submission itself. An activity that failed all its attempts is recorded, then rethrown so
// Temporal still shows the failure.
async function runSubmission(
  input: SubmissionInput,
): Promise<{ result: SubmissionResult; calls: number }> {
  let decisionId: string | null = null;
  let withdrawn = false;
  // The first decision wins: a second approval signal can't swap the decision id mid-run.
  setHandler(approvalSignal, ({ decisionId: id }) => {
    decisionId ??= id;
  });
  setHandler(withdrawnSignal, () => {
    withdrawn = true;
  });
  setHandler(waitingQuery, () => stillWaiting(decisionId, withdrawn));

  // A durable wait: costs nothing while Paul takes days to decide.
  await condition(() => decisionId !== null || withdrawn);
  if (decisionId === null) return { result: { kind: "withdrawn" }, calls: 0 };

  // Old runs keep the call without a start limit, as their history recorded it.
  const startLimit = patched("ns-384-start-limit");
  // Waits with no known end, which alone count toward MAX_WAITS (NS-385). Old runs, replaying,
  // count every wait as before.
  const countsKinds = patched("ns-385-counted-waits");
  let counted = 0;
  for (let waits = 0; ; waits++) {
    let step: Awaited<ReturnType<typeof submitOnce>>;
    try {
      const submit = startLimit ? submitWithStartLimit : submitOnce;
      step = await submit({
        candidateId: input.candidateId,
        applicationId: input.applicationId,
        decisionId,
        packageSha256: input.packageSha256,
      });
    } catch (error) {
      // No pool picked the task up in time: sending is off (or stopped). The run ends here, with
      // one letter, rather than waiting on: Paul's choices on a letter (do it yourself, stop
      // trying) must never be followed by a send he can't see coming (NS-384 review). The
      // approval stays live, so the round can be started again (NS-385). An attempt that started
      // earlier and died isn't read as one (isStartTimeout): it fails as activity_failed below.
      if (error instanceof ActivityFailure && isStartTimeout(error.cause)) {
        return { result: { kind: "not_started" }, calls: Math.max(waits, 1) };
      }
      const reason = error instanceof ActivityFailure ? notApprovedReason(error.cause) : null;
      if (reason !== null) return { result: { kind: "not_approved", reason }, calls: waits + 1 };
      // Stopping the workflow is not a failed submission: an explicit stop records nothing.
      if (isCancellation(error)) throw error;
      // The activity failed for good: a dead letter makes it visible, then the workflow fails so
      // it shows in Temporal too. The input was checked at the start, so this can't fail on it.
      const retryState = error instanceof ActivityFailure ? error.retryState : undefined;
      await recordEnding(input, { kind: "activity_failed" }, failedAttempts(waits, retryState));
      throw error;
    }
    const next = countsKinds ? decide(step, waits, counted) : decide(step, waits);
    if (next.kind === "finish") return { result: next.result, calls: waits + 1 };
    counted = countAfter(step, counted);
    await sleep(next.ms);
  }
}
