import { type Db, recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { ApplicationFailure } from "@temporalio/common";
import { endingKey, NOT_STARTED_NO_BROWSER, NOT_STARTED_SENDING_OFF } from "../workflows/ending.js";
import { scrubbed } from "./pipeline.js";

// The pipeline pool's activity that records a submission workflow's ending as a dead letter
// (NS-226, RES-007, ADR-0007: never a silent drop). recordDeadLetter writes the
// `dead_letter.recorded` feed event in the same transaction, so one ending is one letter and one
// feed line (OBS-001). Ids and codes only: never the package or a message.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type EndingArgs = {
  candidateId: string;
  applicationId: string;
  // The workflow run: the letter's key, one per run.
  runId: string;
  reasonCode: string;
  // Gateway calls made (or the activity's attempts for activity_failed).
  attempts: number;
};

// Bad input never improves on a retry.
const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

// Whether sending applications is on now (Paul's stored apply_browser, else the starting
// setting). Read only to name a `not_started` run's cause: sending on means no browser pool was
// running (no Chromium named, a failed start, an unreadable setting), not that sending was off.
export type SendingOn = (candidateId: CandidateId) => Promise<boolean>;

// The `not_started` letter's cause (robustness pass 2026-12-10, finding 9). A setting that can't
// be read keeps the workflow's own code: the letter must land, and both codes are redriven alike.
async function notStartedCause(
  sendingOn: SendingOn | undefined,
  candidateId: CandidateId,
): Promise<string> {
  if (sendingOn === undefined) return NOT_STARTED_SENDING_OFF;
  try {
    return (await sendingOn(candidateId)) ? NOT_STARTED_NO_BROWSER : NOT_STARTED_SENDING_OFF;
  } catch {
    return NOT_STARTED_SENDING_OFF;
  }
}

export function createEndingActivities(db: Db, sendingOn?: SendingOn) {
  return {
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordSubmissionEnding: scrubbed(
      async (args: EndingArgs): Promise<{ status: "recorded" | "exists" }> => {
        // Ids cross Temporal as JSON: checked again here rather than trusted as branded.
        const candidateId = CandidateId.safeParse(args.candidateId);
        if (!candidateId.success) throw invalid("candidateId is not a uuid");
        if (!UUID.test(args.applicationId)) throw invalid("applicationId is not a uuid");
        if (!UUID.test(args.runId)) throw invalid("runId is not a uuid");
        const reasonCode =
          args.reasonCode === NOT_STARTED_SENDING_OFF
            ? await notStartedCause(sendingOn, candidateId.data)
            : args.reasonCode;
        const result = await recordDeadLetter(db, {
          candidateId: candidateId.data,
          kind: "apply.submission",
          subject: `application:${args.applicationId}`,
          reasonCode,
          attempts: args.attempts,
          idempotencyKey: endingKey(args.applicationId, args.runId),
        });
        // A malformed letter is a bug in this code, not a passing fault.
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
        return { status: result.value.status };
      },
    ),
  };
}

export type EndingActivities = ReturnType<typeof createEndingActivities>;
