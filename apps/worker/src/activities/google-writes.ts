import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { GOOGLE_WRITES_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";
import { scrubbed } from "./pipeline.js";

// Putting what Paul approved in place with the stored write grant (NS-415 slice 3, ADR-0052 item
// 5), on the `pipeline` pool: every few minutes one loop puts approved replies in his Gmail drafts
// (`funnel drafts`' `runDrafts`) and another adds approved prep plans to Northstar's own calendar
// (`funnel prep`'s `writePrep`), the commands' own code. The grant is swapped for an access token
// only when something approved waits, inside the ports, and goes straight into the writer's own
// token type: never in a result, error, log or Temporal's history. Nothing is ever sent.

export type GoogleWritesWhat = "gmail_drafts" | "prep_writes";
export const GOOGLE_WRITES_WHAT: readonly GoogleWritesWhat[] = ["gmail_drafts", "prep_writes"];

// Why the stored grant couldn't be used this pass (the gateway's WriteAccess kinds but `ok`).
export const WRITE_GRANT_STATES = [
  "paused",
  "not_connected",
  "broken",
  "unreadable",
  "client_refused",
  "unavailable",
  "held_back",
] as const;
export type WriteGrantState = (typeof WRITE_GRANT_STATES)[number];

// What one run of the command's steps did: counts and fixed words only.
export type WriteRun = {
  approved: number;
  written: number;
  stuck: number;
  // Why the writing stopped early, by the error's class name (Google not answering), or null.
  stoppedBy: string | null;
  // The grant couldn't be used when something approved was waiting; nothing was written.
  grant: WriteGrantState | null;
};

// Why a letter is recorded: every attempt failed, or (once a day) the grant can't be used in a way
// that needs Paul: this worker can't open it, Google refused the client, or Google stopped it.
export type GoogleWritesLetterWhy = "failed" | "unreadable" | "client_refused" | "broken";

export type GoogleWritesPorts = {
  // The writes client and the vault key are set. Not set up, a pass does nothing.
  ready: () => boolean;
  // One run of the command's steps, with consent bound to the stored write grant.
  run: (what: GoogleWritesWhat, candidateId: CandidateId) => Promise<WriteRun>;
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    what: GoogleWritesWhat;
    key: string;
    why: GoogleWritesLetterWhy;
  }) => ReturnType<typeof recordDeadLetter>;
  now?: () => Date;
};

// Fixed words only: a pass's result lands in Temporal's history.
export type GoogleWritesPass =
  | { ran: false; why: "not_set_up" | "busy" | WriteGrantState }
  | { ran: true; approved: number; written: number; stuck: number; stopped?: true };

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

function readWhat(what: string): GoogleWritesWhat {
  if (what === "gmail_drafts" || what === "prep_writes") return what;
  throw invalid("what is gmail_drafts or prep_writes");
}

// An error's class name only: a database or Google error's message can quote what it read.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

// Grant states that need Paul and stay until he acts: one letter a kind a UTC day names each.
const NEEDS_PAUL: ReadonlySet<WriteGrantState> = new Set(["client_refused", "broken"]);

export function createGoogleWritesActivities(ports: GoogleWritesPorts) {
  // Passes running in this process, by candidate and kind: a retry never writes beside a pass
  // that outlived its timeout (the ledger's claims would hold it back anyway).
  const running = new Set<string>();

  async function letterOnce(
    candidateId: CandidateId,
    what: GoogleWritesWhat,
    why: "client_refused" | "broken",
  ): Promise<void> {
    const day = (ports.now?.() ?? new Date()).toISOString().slice(0, 10);
    const key = `google.write_pass:${candidateId}:${what}:${why}:${day}`;
    let result: Awaited<ReturnType<GoogleWritesPorts["recordLetter"]>>;
    try {
      result = await ports.recordLetter({ candidateId, what, key, why });
    } catch (error) {
      // The error's class only (NS-541): a database error's message can quote its parameters.
      throw ApplicationFailure.retryable(errorName(error), "GoogleWriteFailed");
    }
    if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
  }

  async function pass(candidateId: CandidateId, what: GoogleWritesWhat): Promise<GoogleWritesPass> {
    if (!ports.ready()) return { ran: false, why: "not_set_up" };
    const slot = `${candidateId}:${what}`;
    if (running.has(slot)) return { ran: false, why: "busy" };
    running.add(slot);
    const tick = () => {
      try {
        ports.beat();
      } catch {}
    };
    tick();
    const handle = setInterval(tick, BEAT_MS);
    try {
      let run: WriteRun;
      try {
        run = await ports.run(what, candidateId);
      } catch (error) {
        throw ApplicationFailure.retryable(errorName(error), "GoogleWriteFailed");
      }
      if (run.grant !== null) {
        if (NEEDS_PAUL.has(run.grant)) {
          await letterOnce(candidateId, what, run.grant as "client_refused" | "broken");
        }
        return { ran: false, why: run.grant };
      }
      return {
        ran: true,
        approved: run.approved,
        written: run.written,
        stuck: run.stuck,
        ...(run.stoppedBy !== null ? { stopped: true as const } : {}),
      };
    } finally {
      clearInterval(handle);
      running.delete(slot);
    }
  }

  return {
    async writeGoogle(args: { candidateId: string; what: string }): Promise<GoogleWritesPass> {
      const candidateId = candidate(args.candidateId);
      const what = readWhat(args.what);
      // One span per pass (OBS-001): the kind and its outcome, counts and fixed words only.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("google.write_pass", async (span) => {
          span.setAttribute("northstar.google.what", what);
          try {
            const result = await pass(candidateId, what);
            span.setAttribute(
              "northstar.google.outcome",
              !result.ran ? result.why : result.stopped ? "stopped" : "ran",
            );
            if (result.ran) {
              span.setAttributes({
                "northstar.google.approved": result.approved,
                "northstar.google.written": result.written,
                "northstar.google.stuck": result.stuck,
              });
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
    // A pass that failed all its attempts (RES-007), or a grant this worker can't open: one
    // letter per workflow run each.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordGoogleWritesFailure: scrubbed(
      async (args: {
        candidateId: string;
        what: string;
        key: string;
        why?: string;
      }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const what = readWhat(args.what);
        const why = args.why ?? "failed";
        if (why !== "failed" && why !== "unreadable") throw invalid("why is failed or unreadable");
        const result = await ports.recordLetter({ candidateId, what, key: args.key, why });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };
}

export type GoogleWritesActivities = ReturnType<typeof createGoogleWritesActivities>;

// The letter's fields, kept here so the wiring and tests agree.
export const googleWritesLetter = (
  candidateId: CandidateId,
  what: GoogleWritesWhat,
  key: string,
  why: GoogleWritesLetterWhy = "failed",
) => ({
  candidateId,
  kind: "google.write_pass" as const,
  subject: `candidate:${candidateId}`,
  reasonCode:
    why === "unreadable"
      ? "write_grant_unreadable"
      : why === "client_refused"
        ? "write_client_refused"
        : why === "broken"
          ? "write_grant_broken"
          : `${what}_pass_failed`,
  // A pass that failed every attempt; the others are one pass's answer.
  attempts: why === "failed" ? GOOGLE_WRITES_ATTEMPTS : 1,
  idempotencyKey: key,
});
