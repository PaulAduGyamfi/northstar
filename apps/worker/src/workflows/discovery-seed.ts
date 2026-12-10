import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { DiscoverySeedActivities } from "../activities/discovery-seed.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { discoverySeedFailureKey, planSweep } from "./sweep-plan.js";
import { DISCOVERY_SEED_ATTEMPTS } from "./types.js";

// The worker's daily discovery (NS-382): a pass a day finds new companies' job lists through
// Common Crawl's index (seedBoards), so Paul needn't run `jobs discover`. The first pass runs when
// the loop starts; `ensureLoops` keeps the running loop across worker restarts, so a restart never
// adds a pass. The database's daily cap holds anyway. Deterministic: timers and activities only.

export type DiscoverySeedInput = {
  candidateIds: string[];
  // Minutes between passes (default a day).
  intervalMinutes?: number;
};

export const DEFAULT_DISCOVERY_SEED_INTERVAL_MINUTES = 24 * 60;
// Passes per run before continuing as new: about three months a run at one a day.
export const DISCOVERY_SEED_PASSES_PER_RUN = 100;

// On `pipeline`, like the board poll: a `sourcing` queue waits for its own ticket.
const { seedFromIndex } = proxyActivities<DiscoverySeedActivities>({
  taskQueue: PIPELINE_QUEUE,
  // Up to 200 board checks, one at a time and a second apart per job site (15 s each at most),
  // plus a few index pages: an hour covers it; the heartbeat notices a worker that died.
  startToCloseTimeout: "60 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: DISCOVERY_SEED_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage: retried until the database is back.
const { recordDiscoverySeedFailure } = proxyActivities<DiscoverySeedActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function discoverySeedWorkflow(input: DiscoverySeedInput): Promise<never> {
  const plan = planSweep(input, DEFAULT_DISCOVERY_SEED_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < DISCOVERY_SEED_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        await seedFromIndex({ candidateId });
      } catch (error) {
        // Stopping the workflow is not a failed pass.
        if (isCancellation(error)) throw error;
        // Every attempt failed: one letter for this pass, and tomorrow's pass tries again.
        await recordDiscoverySeedFailure({
          candidateId,
          key: discoverySeedFailureKey(runId, pass),
        });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof discoverySeedWorkflow>(input);
}
