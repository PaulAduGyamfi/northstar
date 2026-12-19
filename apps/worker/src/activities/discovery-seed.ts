import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { SeedResult } from "@northstar/sources";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { DISCOVERY_SEED_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";
import { scrubbed } from "./pipeline.js";

// The worker's daily discovery (NS-382, #803): while Paul's `discovery_seed` setting is on (read
// at the start of every pass, else DISCOVERY_SEED, else on: Paul's choice on #794), one pass runs
// `seedBoards`, the same function `jobs discover` runs, with the same switches (`source:discovery`,
// `source:commoncrawl`, each ATS's), the found boards' breakers and the shared daily cap. Off, it
// does nothing. Its result is counts and a status code only: never a board, company or URL.

export type DiscoverySeedPorts = {
  // Whether finding new companies through the web index is on now, read every pass.
  isOn: (candidateId: CandidateId) => Promise<boolean>;
  // One seedBoards run for the candidate.
  seed: (candidateId: CandidateId) => Promise<SeedResult>;
  // Temporal's activity heartbeat: said at once and every BEAT_MS while a pass runs (a run checks
  // up to 200 boards, at least a second apart per job site, so it takes minutes). No detail.
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
  }) => ReturnType<typeof recordDeadLetter>;
};

// Counts only: a pass's result lands in Temporal's history.
export type DiscoverySeedPass =
  | { on: false }
  // Another pass for this candidate is still running in this worker: this one read nothing.
  | { on: true; busy: true }
  // `paused`: the `source:discovery` switch is off, so nothing was read.
  | { on: true; status: "paused" | "no_titles" | "index_unavailable" }
  | {
      on: true;
      status: "done";
      found: number;
      checked: number;
      kept: number;
      added: number;
      failed: number;
      capped: boolean;
    };

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

// An error's class name only: a database error's message quotes its parameters.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

export function createDiscoverySeedActivities(ports: DiscoverySeedPorts) {
  // Candidates with a pass running in this worker process, so a retry after a timeout never
  // starts a second seeding run beside the first (each one reads the index and the job sites).
  const running = new Set<CandidateId>();
  return {
    async seedFromIndex(args: { candidateId: string }): Promise<DiscoverySeedPass> {
      const candidateId = candidate(args.candidateId);
      // One span per pass (OBS-001): whether it ran and how it ended, codes and counts only.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("discovery_seed.pass", async (span) => {
          try {
            const result = await runPass(candidateId);
            span.setAttribute("northstar.discovery_seed.on", result.on);
            if (result.on && "status" in result) {
              span.setAttribute("northstar.discovery_seed.status", result.status);
            }
            if (result.on && "added" in result) {
              span.setAttribute("northstar.discovery_seed.added", result.added);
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

    // A pass that failed all its attempts (RES-007): one letter per workflow run.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordDiscoverySeedFailure: scrubbed(
      async (args: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const result = await ports.recordLetter({ candidateId, key: args.key });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };

  async function runPass(candidateId: CandidateId): Promise<DiscoverySeedPass> {
    // A setting that can't be read fails this attempt; it never counts as on.
    let on: boolean;
    try {
      on = await ports.isOn(candidateId);
    } catch (error) {
      throw ApplicationFailure.retryable(errorName(error), "DiscoverySeedFailed");
    }
    if (!on) return { on: false };
    if (running.has(candidateId)) return { on: true, busy: true };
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
      let result: SeedResult;
      try {
        result = await ports.seed(candidateId);
      } catch (error) {
        throw ApplicationFailure.retryable(errorName(error), "DiscoverySeedFailed");
      }
      if (result.status !== "done") return { on: true, status: result.status };
      const s = result.summary;
      return {
        on: true,
        status: "done",
        found: s.found,
        checked: s.checked,
        kept: s.kept,
        added: s.added,
        failed: s.failed,
        capped: s.capped,
      };
    } finally {
      clearInterval(handle);
      running.delete(candidateId);
    }
  }
}

export type DiscoverySeedActivities = ReturnType<typeof createDiscoverySeedActivities>;

// The letter's fields, kept here so the wiring and tests agree.
export const discoverySeedLetter = (candidateId: CandidateId, key: string) => ({
  candidateId,
  kind: "jobs.discover" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: "discover_pass_failed",
  attempts: DISCOVERY_SEED_ATTEMPTS,
  idempotencyKey: key,
});
