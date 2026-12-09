import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { GoogleReadToken, ReadAccess } from "@northstar/gateways";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { PERMANENT, permanentReason } from "../permanent.js";
import { GOOGLE_READS_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";

// Reading Gmail and Calendar on its own (NS-320 slice 3, ADR-0040 item 6), on the `pipeline` pool:
// each pass swaps Paul's stored read-only grant for an access token held in this pass only, then
// runs `funnel inbox`'s steps or interview detection with it, the same code the commands run. While
// the `google_reads` switch is off, nothing is connected, or the grant is broken, a pass asks
// nothing. The token never leaves the ports: not in a result, error, log or Temporal's history.

export type GoogleReadsWhat = "inbox" | "interviews";
// Why a letter is recorded: every attempt failed, the stored grant can't be opened, or (NS-357)
// Google refused the read, so retrying wouldn't help.
export type GoogleReadsLetterWhy = "failed" | "unreadable" | "refused";
export const GOOGLE_READS_WHAT: readonly GoogleReadsWhat[] = ["inbox", "interviews"];

export type GoogleReadsPorts = {
  // Whether this pass can run at all: the reads client and the vault key are set, and for the
  // inbox a Claude key too (sorting mail needs the model). Not set up, a pass does nothing.
  ready: (what: GoogleReadsWhat) => boolean;
  // googleReadAccess with the stored grant, the `google_reads` switch and the `google` breaker.
  access: (candidateId: CandidateId) => Promise<ReadAccess>;
  // One run of `funnel inbox`'s steps, or of interview detection, with that token.
  run: (what: GoogleReadsWhat, candidateId: CandidateId, token: GoogleReadToken) => Promise<void>;
  // Temporal's activity heartbeat, at once and every BEAT_MS; no detail.
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    what: GoogleReadsWhat;
    key: string;
    why: GoogleReadsLetterWhy;
  }) => ReturnType<typeof recordDeadLetter>;
};

// Fixed words only: a pass's result lands in Temporal's history.
export type GoogleReadsPass =
  | { ran: false; why: "not_set_up" | "busy" | Exclude<ReadAccess["kind"], "ok"> }
  | { ran: true };

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

function readWhat(what: string): GoogleReadsWhat {
  if (what === "inbox" || what === "interviews") return what;
  throw invalid("what is inbox or interviews");
}

// An error's class name only: a database or Google error's message can quote what it read.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

// A failed step as Temporal sees it: tried once when Google refused the read (NS-357), else
// retried with backoff. Only Google's refusal here: the letter this becomes says Google said no,
// so another kind of permanent error (a Claude refusal) stays retryable until it has its own words.
// The class name only, as before.
const failure = (error: unknown): ApplicationFailure =>
  permanentReason(error) === "google_refused"
    ? ApplicationFailure.nonRetryable(errorName(error), PERMANENT)
    : ApplicationFailure.retryable(errorName(error), "GoogleReadFailed");

export function createGoogleReadsActivities(ports: GoogleReadsPorts) {
  // Passes running in this worker process, by candidate and kind: a pass that outlives its
  // timeout keeps running, and a retry must not read the same mail beside it.
  const running = new Set<string>();
  async function pass(candidateId: CandidateId, what: GoogleReadsWhat): Promise<GoogleReadsPass> {
    if (!ports.ready(what)) return { ran: false, why: "not_set_up" };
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
      let access: ReadAccess;
      try {
        access = await ports.access(candidateId);
      } catch (error) {
        throw failure(error);
      }
      if (access.kind !== "ok") return { ran: false, why: access.kind };
      try {
        await ports.run(what, candidateId, access.token);
      } catch (error) {
        throw failure(error);
      }
      return { ran: true };
    } finally {
      clearInterval(handle);
      running.delete(slot);
    }
  }
  return {
    async readGoogle(args: { candidateId: string; what: string }): Promise<GoogleReadsPass> {
      const candidateId = candidate(args.candidateId);
      const what = readWhat(args.what);
      // One span per pass (OBS-001): the kind and its outcome or why it didn't run, fixed words
      // only; a failure carries its error's class.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("google.read_pass", async (span) => {
          span.setAttribute("northstar.google.what", what);
          try {
            const result = await pass(candidateId, what);
            span.setAttribute("northstar.google.outcome", result.ran ? "ran" : result.why);
            return result;
          } catch (error) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              // A failed pass's ApplicationFailure carries the class name as its message.
              message: error instanceof ApplicationFailure ? error.message : errorName(error),
            });
            throw error;
          } finally {
            span.end();
          }
        });
    },
    // A pass that failed all its attempts (RES-007): one letter per workflow run.
    // `why` is "unreadable" for a stored grant this worker can't open (its vault key isn't the
    // API's, or the copy changed): passes keep asking nothing, so a letter is the visible item.
    async recordGoogleReadsFailure(args: {
      candidateId: string;
      what: string;
      key: string;
      why?: string;
    }): Promise<void> {
      const candidateId = candidate(args.candidateId);
      const what = readWhat(args.what);
      const why = args.why ?? "failed";
      if (why !== "failed" && why !== "unreadable" && why !== "refused") {
        throw invalid("why is failed, unreadable or refused");
      }
      const result = await ports.recordLetter({ candidateId, what, key: args.key, why });
      if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
    },
  };
}

export type GoogleReadsActivities = ReturnType<typeof createGoogleReadsActivities>;

// The letter's fields, kept here so the wiring and tests agree.
export const googleReadsLetter = (
  candidateId: CandidateId,
  what: GoogleReadsWhat,
  key: string,
  why: GoogleReadsLetterWhy = "failed",
) => ({
  candidateId,
  kind: "google.read_pass" as const,
  subject: `candidate:${candidateId}`,
  reasonCode:
    why === "unreadable"
      ? "grant_unreadable"
      : why === "refused"
        ? `${what}_refused`
        : `${what}_pass_failed`,
  // An unreadable grant and a refusal are one try's answer, not an exhausted retry.
  attempts: why === "failed" ? GOOGLE_READS_ATTEMPTS : 1,
  idempotencyKey: key,
});
