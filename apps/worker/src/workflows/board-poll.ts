import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { BoardPollActivities } from "../activities/board-poll.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { boardPollFailureKey, planSweep } from "./sweep-plan.js";
import { BOARD_POLL_ATTEMPTS } from "./types.js";

// The worker's board poll (NS-294, ADR-0015), on a durable interval: each pass reads the boards
// that are due by their tier, then scores and alerts, so new jobs arrive without `jobs run` open in
// a terminal. A pass a minute, the same tick as `jobs run`: each board's own tier (10, 20 or 60
// minutes) decides whether it is read. Deterministic: timers and activities only.

export type BoardPollInput = {
  candidateIds: string[];
  // Minutes between passes (default 1, like `jobs run`).
  intervalMinutes?: number;
};

export const DEFAULT_BOARD_POLL_INTERVAL_MINUTES = 1;
// Passes per run before continuing as new, so the history stays small.
export const BOARD_POLL_PASSES_PER_RUN = 100;

// On `pipeline`, not a `sourcing` queue of its own (RES-001 lists one): a new queue needs its own
// heartbeat row (the worker_heartbeat CHECK, a migration) and pool limit, so it waits for its own
// ticket. A pass is short and heartbeats, so it holds one pipeline slot for minutes at most.
const { pollBoards } = proxyActivities<BoardPollActivities>({
  taskQueue: PIPELINE_QUEUE,
  // One request per due board, one at a time (15 s each at most, two for Workday and HN), then
  // scoring and alerts. 30 minutes covers well over 60 boards due at once (after downtime); the
  // heartbeat, not this, notices a worker that died.
  startToCloseTimeout: "30 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "10 seconds",
    backoffCoefficient: 2,
    maximumAttempts: BOARD_POLL_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage: retried until the database is back,
// at most 5 minutes apart.
const { recordBoardPollFailure } = proxyActivities<BoardPollActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function boardPollWorkflow(input: BoardPollInput): Promise<never> {
  const plan = planSweep(input, DEFAULT_BOARD_POLL_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < BOARD_POLL_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        await pollBoards({ candidateId });
      } catch (error) {
        // Stopping the workflow is not a failed pass.
        if (isCancellation(error)) throw error;
        // Every attempt failed: a dead letter makes it visible, and the next pass reads again.
        await recordBoardPollFailure({ candidateId, key: boardPollFailureKey(runId) });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof boardPollWorkflow>(input);
}
