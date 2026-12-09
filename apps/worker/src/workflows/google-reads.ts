import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { GoogleReadsActivities } from "../activities/google-reads.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { isPermanentFailure } from "./permanent-failure.js";
import {
  googleReadsFailureKey,
  googleReadsRefusedKey,
  googleReadsUnreadableKey,
  planSweep,
} from "./sweep-plan.js";
import { GOOGLE_READS_ATTEMPTS, PERMANENT } from "./types.js";

// Reading Gmail and Calendar on their own (NS-320 slice 3, ADR-0040 item 6), on a durable
// interval: the inbox every 15 minutes, interview detection every hour. One workflow per kind;
// each pass does nothing until Paul connects Gmail and Calendar. Deterministic: timers and
// activities only.

export type GoogleReadsInput = {
  candidateIds: string[];
  what: "inbox" | "interviews";
  // Minutes between passes (default 15 for the inbox, 60 for interviews).
  intervalMinutes?: number;
};

export const GOOGLE_READS_INTERVAL_MINUTES = { inbox: 15, interviews: 60 } as const;
// Passes per run before continuing as new, so the history stays small.
export const GOOGLE_READS_PASSES_PER_RUN = 100;

// On `pipeline`, not `inbox` and `calendar` queues of their own: a new queue needs its own
// heartbeat row (the worker_heartbeat CHECK, a migration) and pool limit, as for the board poll.
const { readGoogle } = proxyActivities<GoogleReadsActivities>({
  taskQueue: PIPELINE_QUEUE,
  // Up to 200 messages listed, 25 sorted and 10 graded, replied and nudged a run, each through its
  // breaker; 30 minutes covers it, and the heartbeat notices a worker that died.
  startToCloseTimeout: "30 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: GOOGLE_READS_ATTEMPTS,
    // NS-357: a permanent answer is tried once (the activity also throws it as non-retryable).
    nonRetryableErrorTypes: ["InvalidInput", PERMANENT],
  },
});

// The dead letter must land even through a database outage.
const { recordGoogleReadsFailure } = proxyActivities<GoogleReadsActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function googleReadsWorkflow(input: GoogleReadsInput): Promise<never> {
  if (input.what !== "inbox" && input.what !== "interviews") {
    throw ApplicationFailure.nonRetryable("what is inbox or interviews", "InvalidInput");
  }
  const plan = planSweep(input, GOOGLE_READS_INTERVAL_MINUTES[input.what]);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < GOOGLE_READS_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        const pass = await readGoogle({ candidateId, what: input.what });
        // A grant this worker can't open never reads, pass after pass: one letter a run says so.
        if (!pass.ran && pass.why === "unreadable") {
          await recordGoogleReadsFailure({
            candidateId,
            what: input.what,
            key: googleReadsUnreadableKey(input.what, runId),
            why: "unreadable",
          });
        }
      } catch (error) {
        if (isCancellation(error)) throw error;
        // Google refused the read (NS-357): tried once, and its own letter says retrying won't
        // help. Otherwise every attempt failed. Either way the next pass reads again.
        const refused = isPermanentFailure(error);
        await recordGoogleReadsFailure({
          candidateId,
          what: input.what,
          key: refused
            ? googleReadsRefusedKey(input.what, runId)
            : googleReadsFailureKey(input.what, runId),
          ...(refused ? { why: "refused" } : {}),
        });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof googleReadsWorkflow>(input);
}
