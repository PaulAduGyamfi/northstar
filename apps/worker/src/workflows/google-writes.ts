import {
  ApplicationFailure,
  continueAsNew,
  isCancellation,
  proxyActivities,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";
import type { GoogleWritesActivities } from "../activities/google-writes.js";
import { PIPELINE_QUEUE } from "../queues.js";
import { googleWritesFailureKey, googleWritesUnreadableKey, planSweep } from "./sweep-plan.js";
import { GOOGLE_WRITES_ATTEMPTS } from "./types.js";

// Putting approved replies in Gmail drafts and approved prep plans on Northstar's calendar with
// the stored write grant (NS-415 slice 3, ADR-0052 item 5), on a durable interval. One workflow
// per kind; each pass does nothing until Paul allows it in Settings, and asks Google nothing while
// nothing approved waits. Deterministic: timers and activities only.

export type GoogleWritesInput = {
  candidateIds: string[];
  what: "gmail_drafts" | "prep_writes";
  // Minutes between passes (default 5).
  intervalMinutes?: number;
};

export const GOOGLE_WRITES_INTERVAL_MINUTES = 5;
// Passes per run before continuing as new, so the history stays small.
export const GOOGLE_WRITES_PASSES_PER_RUN = 100;

// On `pipeline`, as the reads are: a new queue needs its own heartbeat row and pool limit.
const { writeGoogle } = proxyActivities<GoogleWritesActivities>({
  taskQueue: PIPELINE_QUEUE,
  // At most 50 approved items a pass (the readers' own limit), each one Google call or a few.
  startToCloseTimeout: "10 minutes",
  heartbeatTimeout: "2 minutes",
  retry: {
    initialInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: GOOGLE_WRITES_ATTEMPTS,
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

// The dead letter must land even through a database outage.
const { recordGoogleWritesFailure } = proxyActivities<GoogleWritesActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes: ["InvalidInput"],
  },
});

export async function googleWritesWorkflow(input: GoogleWritesInput): Promise<never> {
  if (input.what !== "gmail_drafts" && input.what !== "prep_writes") {
    throw ApplicationFailure.nonRetryable("what is gmail_drafts or prep_writes", "InvalidInput");
  }
  const plan = planSweep(input, GOOGLE_WRITES_INTERVAL_MINUTES);
  if (!plan.ok) throw ApplicationFailure.nonRetryable(plan.problem, "InvalidInput");
  const { runId } = workflowInfo();
  for (let pass = 0; pass < GOOGLE_WRITES_PASSES_PER_RUN; pass++) {
    for (const candidateId of plan.candidateIds) {
      try {
        const result = await writeGoogle({ candidateId, what: input.what });
        // A grant this worker can't open never writes, pass after pass: one letter a run says so.
        if (!result.ran && result.why === "unreadable") {
          await recordGoogleWritesFailure({
            candidateId,
            what: input.what,
            key: googleWritesUnreadableKey(input.what, runId),
            why: "unreadable",
          });
        }
      } catch (error) {
        if (isCancellation(error)) throw error;
        // Every attempt failed: one letter a run, and the next pass tries again.
        await recordGoogleWritesFailure({
          candidateId,
          what: input.what,
          key: googleWritesFailureKey(input.what, runId),
        });
      }
    }
    await sleep(`${plan.minutes} minutes`);
  }
  return continueAsNew<typeof googleWritesWorkflow>(input);
}
