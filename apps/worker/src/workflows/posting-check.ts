import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { PostingCheckActivities } from "../activities/posting-check.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { planSweep, postingCheckFailureKey } from "./sweep-plan.js";
import { POSTING_CHECK_ATTEMPTS } from "./types.js";

// The worker's posting liveness check (#794 item 31, SRC-010): a pass an hour re-checks saved jobs'
// postings with `checkPass`, so a closed posting leaves the queue without Paul running
// `jobs check`. The first pass runs when the loop starts; `ensureLoops` keeps the running loop
// across worker restarts. Its own loop, never a step of the board poll, so a failing check
// neither holds the poll back nor hides behind it. Deterministic: timers and activities only.

export type PostingCheckInput = {
  candidateIds: string[];
  // Minutes between passes (default an hour).
  intervalMinutes?: number;
};

export const DEFAULT_POSTING_CHECK_INTERVAL_MINUTES = 60;
// Passes per run before continuing as new: about four days a run at one an hour.
export const POSTING_CHECK_PASSES_PER_RUN = 100;

// On `pipeline`, like the board poll: a `sourcing` queue waits for its own ticket.
const { checkPostings } = proxyActivities<PostingCheckActivities>({
  taskQueue: PIPELINE_QUEUE,
  // Up to 50 reads, one at a time, each within the safe fetcher's 15 s: 15 minutes covers it; the
  // heartbeat notices a worker that died.
  startToCloseTimeout: "15 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: POSTING_CHECK_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage: retried until the database is back.
const { recordPostingCheckFailure } = proxyActivities<PostingCheckActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function postingCheckWorkflow(input: PostingCheckInput): Promise<never> {
  const plan = planSweep(input, DEFAULT_POSTING_CHECK_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < POSTING_CHECK_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        await checkPostings({ candidateId });
      } catch (error) {
        // Stopping the workflow is not a failed pass.
        if (isCancellation(error)) throw error;
        // Every attempt failed: one letter for this pass, and the next hour's pass tries again.
        await recordPostingCheckFailure({
          candidateId,
          key: postingCheckFailureKey(runId, pass),
        });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof postingCheckWorkflow>(input);
}
