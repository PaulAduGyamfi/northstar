import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { ProviderPollActivities } from "../activities/provider-poll.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { planSweep, providerPollFailureKey } from "./sweep-plan.js";
import { PROVIDER_POLL_ATTEMPTS } from "./types.js";

// The job-data provider's poll (NS-527): a pass every `intervalMinutes` asks the provider for the
// day's new postings matching Paul's preferences and saves them. `ensureLoops` starts it only
// while `JOB_DATA=on` and a real key is set, with the interval its daily request cap allows.
// Deterministic: timers and activities only.

export type ProviderPollInput = {
  candidateIds: string[];
  // Minutes between passes (default 6 hours: 4 requests a day, the client's default cap).
  intervalMinutes?: number;
};

export const DEFAULT_PROVIDER_POLL_INTERVAL_MINUTES = 360;
// A pass the board poll's lease held back tries again this soon, not a whole interval later.
export const PROVIDER_POLL_BUSY_MINUTES = 5;
// Passes per run before continuing as new, so the history stays small.
export const PROVIDER_POLL_PASSES_PER_RUN = 100;

// On `pipeline`, like the board poll: a `sourcing` queue waits for its own ticket.
const { pollProvider } = proxyActivities<ProviderPollActivities>({
  taskQueue: PIPELINE_QUEUE,
  // One request (the client's own 65 s limit), up to 100 saves, then scoring: 15 minutes covers
  // it; the heartbeat notices a worker that died.
  startToCloseTimeout: "15 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: PROVIDER_POLL_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage: retried until the database is back.
const { recordProviderPollFailure } = proxyActivities<ProviderPollActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function providerPollWorkflow(input: ProviderPollInput): Promise<never> {
  const plan = planSweep(input, DEFAULT_PROVIDER_POLL_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < PROVIDER_POLL_PASSES_PER_RUN; pass++) {
    let held = false;
    for (const candidateId of plan.candidateIds) {
      try {
        const result = await pollProvider({ candidateId });
        if (result.status === "busy" || result.status === "running") held = true;
      } catch (error) {
        // Stopping the workflow is not a failed pass.
        if (isCancellation(error)) throw error;
        // Every attempt failed: one letter for this pass, and the next pass asks again.
        await recordProviderPollFailure({ candidateId, key: providerPollFailureKey(runId, pass) });
      }
    }
    // Held back by another sourcing pass: soon again, not a whole interval later.
    await sleep(`${held ? PROVIDER_POLL_BUSY_MINUTES : plan.minutes} minutes`);
  }
  return continueAsNew<typeof providerPollWorkflow>(input);
}
