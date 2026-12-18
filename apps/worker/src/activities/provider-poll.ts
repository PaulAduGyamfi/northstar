import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { ProviderPassResult } from "@northstar/sources";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { PROVIDER_POLL_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";
import { scrubbed } from "./pipeline.js";

// The job-data provider's poll (NS-527): a pass asks the provider once for the day's new postings
// matching Paul's stored preferences (`providerPass`), saves them through the usual dedupe and
// write path without discovery (the provider's terms §9.7), then scores what it saved so the
// queue can pick it up. The loop starts only while `JOB_DATA=on` and a real key is set; the
// client also holds its own switch, breaker and daily and monthly caps. It shares the board
// poll's database lease, so one sourcing pass runs at a time per candidate across processes, and
// two passes can never both get under the client's caps. Its result is counts and codes only.

export type ProviderPollPorts = {
  // One pass while holding the lease, or `busy` when another pass (the board poll's, or `jobs
  // run` in a terminal) holds it.
  pass: (candidateId: CandidateId) => Promise<ProviderPassResult | { status: "busy" }>;
  // The board poll's scoring step: local reposts, then fit scores, so saved jobs reach the queue.
  score: (candidateId: CandidateId) => Promise<unknown>;
  // Temporal's activity heartbeat: said at once and every BEAT_MS while a pass runs. No detail.
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
  }) => ReturnType<typeof recordDeadLetter>;
  // A scoring step that threw: its error's class only, logged by the wiring. Never fails the pass.
  onScoreError?: (errorClass: string) => void;
};

// Counts and codes only: a pass's result lands in Temporal's history.
export type ProviderPollPass = ProviderPassResult | { status: "busy" } | { status: "running" };

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

// An error's class name only: a database error's message quotes its parameters.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

export function createProviderPollActivities(ports: ProviderPollPorts) {
  // Candidates with a pass running in this worker process, so a retry after a timeout never runs
  // a second request beside the first.
  const running = new Set<CandidateId>();
  return {
    async pollProvider(args: { candidateId: string }): Promise<ProviderPollPass> {
      const candidateId = candidate(args.candidateId);
      // One span per pass (OBS-001): the outcome and counts only.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("provider_poll.pass", async (span) => {
          try {
            const result = await runPass(candidateId);
            span.setAttribute("northstar.provider_poll.status", result.status);
            if (result.status === "jobs") {
              for (const key of [
                "asked",
                "dropped",
                "created",
                "merged",
                "refused",
                "failed",
                "unsaved",
              ] as const) {
                span.setAttribute(`northstar.provider_poll.${key}`, result[key]);
              }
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

    // A pass that failed all its attempts (RES-007): one letter per run.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordProviderPollFailure: scrubbed(
      async (args: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const result = await ports.recordLetter({ candidateId, key: args.key });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };

  async function runPass(candidateId: CandidateId): Promise<ProviderPollPass> {
    if (running.has(candidateId)) return { status: "running" };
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
      let result: ProviderPassResult | { status: "busy" };
      try {
        result = await ports.pass(candidateId);
      } catch (error) {
        // The database (preferences, the lease, a read) or a refused request shape: the attempt
        // fails and Temporal retries it. A posting that can't be saved is counted, never thrown.
        throw ApplicationFailure.retryable(errorName(error), "ProviderPollFailed");
      }
      // Saved or merged jobs are scored now, so they reach the queue without waiting for the
      // board poll (which may be off). A scoring failure is logged and never fails the pass: the
      // jobs are saved, and the next board poll or provider pass scores them.
      if (result.status === "jobs" && result.created + result.merged > 0) {
        try {
          await ports.score(candidateId);
        } catch (error) {
          ports.onScoreError?.(errorName(error));
        }
      }
      return result;
    } finally {
      clearInterval(handle);
      running.delete(candidateId);
    }
  }
}

export type ProviderPollActivities = ReturnType<typeof createProviderPollActivities>;

// The letter's fields, kept here so the wiring and tests agree: its own kind, so Status words it
// as this search (every few hours), never as the board poll's (every minute).
export const providerPollLetter = (candidateId: CandidateId, key: string) => ({
  candidateId,
  kind: "jobs.provider" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: "provider_pass_failed",
  attempts: PROVIDER_POLL_ATTEMPTS,
  idempotencyKey: key,
});
