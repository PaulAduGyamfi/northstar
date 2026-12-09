import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { PrepPlanActivities } from "../activities/prep-plan.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { planSweep, prepPlanFailureKey } from "./sweep-plan.js";
import { PREP_PLAN_ATTEMPTS } from "./types.js";

// Interview prep planning on its own (NS-355 slice 2, CAL-003), on a durable interval: each pass
// plans prep for confirmed, upcoming interviews and files each plan with the Gate. Hourly, the
// same tick as interview detection, whose newly confirmed interviews it plans. Deterministic:
// timers and activities only.

export type PrepPlanInput = {
  candidateIds: string[];
  // Minutes between passes (default 60).
  intervalMinutes?: number;
};

export const DEFAULT_PREP_PLAN_INTERVAL_MINUTES = 60;
// Passes per run before continuing as new, so the history stays small.
export const PREP_PLAN_PASSES_PER_RUN = 100;

// On `pipeline`, not a `calendar` queue of its own: a new queue needs its own heartbeat row (the
// worker_heartbeat CHECK, a migration) and pool limit, as for the board poll. A pass only reads
// and writes the database, so it holds one slot for seconds.
const { planPrep } = proxyActivities<PrepPlanActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "5 minutes",
  retry: {
    initialInterval: "10 seconds",
    backoffCoefficient: 2,
    maximumAttempts: PREP_PLAN_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage.
const { recordPrepPlanFailure } = proxyActivities<PrepPlanActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function prepPlanWorkflow(input: PrepPlanInput): Promise<never> {
  const plan = planSweep(input, DEFAULT_PREP_PLAN_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < PREP_PLAN_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        await planPrep({ candidateId });
      } catch (error) {
        // Stopping the workflow is not a failed pass.
        if (isCancellation(error)) throw error;
        // Every attempt failed: a dead letter makes it visible, and the next pass plans again.
        await recordPrepPlanFailure({ candidateId, key: prepPlanFailureKey(runId) });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof prepPlanWorkflow>(input);
}
