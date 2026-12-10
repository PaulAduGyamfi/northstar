import {
  ActivityFailure,
  type ActivityOptions,
  ApplicationFailure,
  condition,
  defineQuery,
  defineSignal,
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
import { decide, isStartTimeout, notApprovedReason, stillWaiting } from "./decide.js";
import {
  endingLetter,
  failedAttempts,
  inputProblem,
  NOT_STARTED_REASON,
  type SubmissionEnding,
} from "./ending.js";
import { NOT_APPROVED, SUBMIT_ATTEMPTS, type SubmissionResult } from "./types.js";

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
// Runs that wait this many limits with the pool never picking them up end (about 14 days), so a
// run can't live for good while sending stays off; its ending is its own letter.
const MAX_NOT_STARTED = 14 * 24;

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
// timeout; the workflow records one letter and asks again (runSubmission). An hour, not less:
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
  await recordSubmissionEnding({
    candidateId: input.candidateId,
    applicationId: input.applicationId,
    runId: workflowInfo().runId,
    ...letter,
  });
}

// The one letter of a run whose task the browser pool didn't pick up (NS-384): its own key, so the
// run's ending can still record its letter later.
async function recordNotStarted(input: SubmissionInput): Promise<void> {
  await recordSubmissionEnding({
    candidateId: input.candidateId,
    applicationId: input.applicationId,
    runId: workflowInfo().runId,
    reasonCode: NOT_STARTED_REASON,
    attempts: 1,
    stage: "not_started",
  });
}

export async function submissionWorkflow(input: SubmissionInput): Promise<SubmissionResult> {
  const problem = inputProblem(input);
  if (problem !== null) throw ApplicationFailure.nonRetryable(problem, "InvalidInput");
  const { result, calls } = await runSubmission(input);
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

  // Calls that reached the gateway, and the "not now" waits between them (decide's MAX_WAITS).
  let calls = 0;
  let waits = 0;
  // Times the task waited out its start limit with no browser pool to pick it up (NS-384).
  let notStarted = 0;
  // Old runs keep the call without a start limit, as their history recorded it.
  const startLimit = patched("ns-384-start-limit");
  for (;;) {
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
      // No pool picked the task up in time: sending is off (or stopped). Nothing was claimed, so
      // asking again is safe. The first time in a run is one letter Paul sees; then the run keeps
      // asking, so it goes on by itself once sending is back.
      if (error instanceof ActivityFailure && isStartTimeout(error.cause)) {
        notStarted++;
        if (notStarted === 1) await recordNotStarted(input);
        if (notStarted >= MAX_NOT_STARTED) {
          return { result: { kind: "not_started" }, calls: Math.max(calls, 1) };
        }
        continue;
      }
      calls++;
      const reason = error instanceof ActivityFailure ? notApprovedReason(error.cause) : null;
      if (reason !== null) return { result: { kind: "not_approved", reason }, calls };
      // Stopping the workflow is not a failed submission: an explicit stop records nothing.
      if (isCancellation(error)) throw error;
      // The activity failed for good: a dead letter makes it visible, then the workflow fails so
      // it shows in Temporal too. The input was checked at the start, so this can't fail on it.
      const retryState = error instanceof ActivityFailure ? error.retryState : undefined;
      await recordEnding(input, { kind: "activity_failed" }, failedAttempts(calls - 1, retryState));
      throw error;
    }
    calls++;
    const next = decide(step, waits);
    if (next.kind === "finish") return { result: next.result, calls };
    waits++;
    await sleep(next.ms);
  }
}
