import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { CheckPassSummary } from "@northstar/sources";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { POSTING_CHECK_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";

// The worker's posting liveness check (#794 item 31, SRC-010): an hourly pass runs `checkPass`,
// the same function `jobs check` runs, with the same stored `source:<ats>` switches and breakers
// and the same due rule (`checkWindow`: jobs not tried in a day, closed ones weekly, at most 50).
// A job closes after two closed answers in a row, and its application that hasn't gone out is
// withdrawn, so a closed posting stops being tailored, drafted for or sent without Paul running
// the command. It has no setting of its own: it only reads public job APIs, and pausing a job
// site's `source:<ats>` switch holds its postings back. Its result is counts only: never a job,
// company or URL.

export type PostingCheckPorts = {
  // One checkPass run for the candidate.
  check: (candidateId: CandidateId) => Promise<CheckPassSummary>;
  // Temporal's activity heartbeat: said at once and every BEAT_MS while a pass runs (up to 50
  // reads, each with the safe fetcher's 15 s limit). No detail.
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
  }) => ReturnType<typeof recordDeadLetter>;
};

// Counts only: a pass's result lands in Temporal's history.
export type PostingCheckPass =
  // Another pass for this candidate is still running in this worker: this one read nothing.
  { busy: true } | ({ busy: false } & CheckPassSummary);

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

// An error's class name only: a database error's message quotes its parameters.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

export function createPostingCheckActivities(ports: PostingCheckPorts) {
  // Candidates with a pass running in this worker process, so a retry after a timeout never runs
  // a second pass beside the first (each reads the job sites).
  const running = new Set<CandidateId>();
  return {
    async checkPostings(args: { candidateId: string }): Promise<PostingCheckPass> {
      const candidateId = candidate(args.candidateId);
      // One span per pass (OBS-001): counts only.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("posting_check.pass", async (span) => {
          try {
            const result = await runPass(candidateId);
            span.setAttribute("northstar.posting_check.busy", result.busy);
            if (!result.busy) {
              span.setAttribute("northstar.posting_check.checked", result.checked);
              span.setAttribute("northstar.posting_check.closed", result.closed);
              span.setAttribute("northstar.posting_check.held_back", result.heldBack);
              // -1: the withdraw step failed this pass (checkPass gives null); the next pass tries again.
              span.setAttribute("northstar.posting_check.withdrawn", result.withdrawn ?? -1);
            }
            return result;
          } catch (error) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: error instanceof ApplicationFailure ? error.message : errorName(error),
            });
            throw error;
          } finally {
            span.end();
          }
        });
    },

    // A pass that failed all its attempts (RES-007): one letter per pass that failed.
    async recordPostingCheckFailure(args: { candidateId: string; key: string }): Promise<void> {
      const candidateId = candidate(args.candidateId);
      const result = await ports.recordLetter({ candidateId, key: args.key });
      if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
    },
  };

  async function runPass(candidateId: CandidateId): Promise<PostingCheckPass> {
    if (running.has(candidateId)) return { busy: true };
    running.add(candidateId);
    // A heartbeat that can't be sent never changes the pass.
    const tick = () => {
      try {
        ports.beat();
      } catch {}
    };
    tick();
    const handle = setInterval(tick, BEAT_MS);
    try {
      // checkPass never throws for one job; a throw here is the database's (reading what is due),
      // so the attempt fails and Temporal retries it.
      return { busy: false, ...(await ports.check(candidateId)) };
    } catch (error) {
      throw ApplicationFailure.retryable(errorName(error), "PostingCheckFailed");
    } finally {
      clearInterval(handle);
      running.delete(candidateId);
    }
  }
}

export type PostingCheckActivities = ReturnType<typeof createPostingCheckActivities>;

// The letter's fields, kept here so the wiring and tests agree.
export const postingCheckLetter = (candidateId: CandidateId, key: string) => ({
  candidateId,
  kind: "jobs.check" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: "check_pass_failed",
  attempts: POSTING_CHECK_ATTEMPTS,
  idempotencyKey: key,
});
