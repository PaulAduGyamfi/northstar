import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { FunnelConfigError } from "@northstar/funnel";
import type { GoogleReadToken, ReadAccess } from "@northstar/gateways";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { PERMANENT, permanentReason } from "../permanent.js";
import { GOOGLE_READS_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";
import { scrubbed } from "./pipeline.js";

// Reading Gmail and Calendar on its own (NS-320 slice 3, ADR-0040 item 6), on the `pipeline` pool:
// each pass swaps Paul's stored read-only grant for an access token held in this pass only, then
// runs `funnel inbox`'s steps or interview detection with it, the same code the commands run. While
// the `google_reads` switch is off, nothing is connected, or the grant is broken, a pass asks
// nothing. The token never leaves the ports: not in a result, error, log or Temporal's history.

export type GoogleReadsWhat = "inbox" | "interviews";
// Why a letter is recorded: every attempt failed, the stored grant can't be opened, (NS-357)
// Google refused the read, so retrying wouldn't help, or (NS-375) a step of the inbox run stopped
// partway, which the run itself reports instead of throwing.
// (Robustness pass 2026-12-10, finding 11) Google refused the reads client itself.
export type GoogleReadsLetterWhy =
  | "failed"
  | "unreadable"
  | "refused"
  | "stopped"
  | "client_refused";

// The inbox run's steps, in the order it runs them (`runInboxWith`'s report: `<step>StoppedBy`).
export const INBOX_STEPS = [
  "poll",
  "classify",
  "status",
  "grade",
  "reply",
  "nudge",
  "alerts",
  // NS-538 slice 4c-3b: closing outreach follow-ups whose company wrote back.
  "outreach",
] as const;
export type InboxStep = (typeof INBOX_STEPS)[number];
// Interview detection's one step (robustness pass 2026-12-10, #794): its stop is lettered by
// the same rule as an inbox step's.
export type ReadStep = InboxStep | "detect";
// One step that stopped partway, and the class name of what stopped it.
export type InboxStop = { step: ReadStep; by: string };
// Stops that make no letter (`funnel inbox`'s own rule, AGENTS.md): a call held back by a switch,
// a breaker or the spend cap, and recruiter reading turned off (`heldBack`, read as a clean run).
// `HeldBack` also covers a guard that couldn't read its switch or breaker; the report carries only
// the class name, so that rare fault reads the same.
// `NeedsModel`: mail waiting unsorted for a Claude key (NS-374 item 38), a setup choice, not a fault.
const CHOSEN_STOPS: ReadonlySet<string> = new Set([
  "HeldBack",
  "RecruiterExtractOff",
  "NeedsModel",
]);
// Gmail or the Claude API not answering: the `gmail` or `anthropic` breaker already shows it on
// Status, so no letter blames the work, but the pass still reads as trouble (`stopped`).
// Calendar not answering is the same (`CalendarUnavailable`, from detection's `read`). Gmail or
// Claude refusing outright (`GmailRefused`, `LlmRefused`) is not: no breaker counts a refusal, so
// it is lettered like any fault.
const OUTAGE_STOPS: ReadonlySet<string> = new Set([
  "GmailError",
  "LlmTransportError",
  "CalendarUnavailable",
]);

// The steps an inbox run's report says stopped, from its `<step>StoppedBy` fields (NS-375).
export function inboxStops(
  report: Partial<Record<`${InboxStep}StoppedBy`, string | null>> & { needsModel?: number },
): InboxStop[] {
  const stops: InboxStop[] = [];
  for (const step of INBOX_STEPS) {
    const by = report[`${step}StoppedBy`];
    if (typeof by === "string") stops.push({ step, by });
  }
  // Mail left unsorted for want of a Claude key reads as held back on the pass's span, never a
  // letter (NS-374 item 38).
  if ((report.needsModel ?? 0) > 0 && typeof report.classifyStoppedBy !== "string") {
    stops.push({ step: "classify", by: "NeedsModel" });
  }
  return stops;
}
// Where interview detection stopped (`runInterviewsWith`'s report), as a `detect` step: Calendar
// not answering is an outage, a read held back on purpose is held back; Google refusing the read, the applications or a store failing are
// each a letter. Its fixed code only.
export function interviewStops(report: { stoppedBy: string | null }): InboxStop[] {
  if (report.stoppedBy === null) return [];
  const by =
    report.stoppedBy === "read"
      ? "CalendarUnavailable"
      : // Held back on purpose, as an inbox step's `HeldBack` is: never a letter or trouble.
        report.stoppedBy === "held_back"
        ? "HeldBack"
        : report.stoppedBy;
  return [{ step: "detect", by }];
}
export const GOOGLE_READS_WHAT: readonly GoogleReadsWhat[] = ["inbox", "interviews"];

export type GoogleReadsPorts = {
  // Whether this pass can run at all: the reads client and the vault key are set (the inbox needs
  // no Claude key since NS-374 item 38). Not set up, a pass does nothing.
  ready: (what: GoogleReadsWhat) => boolean;
  // googleReadAccess with the stored grant, the `google_reads` switch and the `google` breaker.
  access: (candidateId: CandidateId) => Promise<ReadAccess>;
  // One run of `funnel inbox`'s steps, or of interview detection, with that token. Each answers
  // the steps that stopped partway (NS-375; detection since the 2026-12-10 pass, #794).
  run: (
    what: GoogleReadsWhat,
    candidateId: CandidateId,
    token: GoogleReadToken,
  ) => Promise<readonly InboxStop[] | undefined>;
  // Temporal's activity heartbeat, at once and every BEAT_MS; no detail.
  beat: () => void;
  recordLetter: (letter: {
    candidateId: CandidateId;
    what: GoogleReadsWhat;
    key: string;
    why: GoogleReadsLetterWhy;
    step?: ReadStep;
  }) => ReturnType<typeof recordDeadLetter>;
  // Today's UTC day, for the stopped-step letters' keys (one a step a day).
  now?: () => Date;
};

// Fixed words only: a pass's result lands in Temporal's history.
export type GoogleReadsPass =
  | { ran: false; why: "not_set_up" | "busy" | Exclude<ReadAccess["kind"], "ok"> }
  // `stopped`: inbox steps that stopped partway by a fault, each now a letter (NS-375);
  // `heldBack`: steps a switch, breaker or the spend cap held back. Step names only.
  | { ran: true; stopped?: ReadStep[]; heldBack?: ReadStep[] };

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
// The class name only, as before. A wrong setting keeps its fixed words, which name the setting and
// never its value, so the log can say which one to fix (NS-534).
const failure = (error: unknown): ApplicationFailure =>
  permanentReason(error) === "google_refused"
    ? ApplicationFailure.nonRetryable(errorName(error), PERMANENT)
    : ApplicationFailure.retryable(
        error instanceof FunnelConfigError ? error.message : errorName(error),
        "GoogleReadFailed",
      );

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
      if (access.kind === "client_refused") await clientRefused(candidateId, what);
      if (access.kind !== "ok") return { ran: false, why: access.kind };
      let stops: readonly InboxStop[] | undefined;
      try {
        stops = await ports.run(what, candidateId, access.token);
      } catch (error) {
        throw failure(error);
      }
      return await reportStops(candidateId, what, Array.isArray(stops) ? stops : []);
    } finally {
      clearInterval(handle);
      running.delete(slot);
    }
  }
  // Google refused the reads client (a deleted client or a wrong secret): every pass gets the
  // same answer until Paul fixes the settings file, so one letter a kind a UTC day names it, apart
  // from Google not answering. A letter that can't be recorded fails the pass, so a retry records
  // it (the pass asked Google nothing else).
  async function clientRefused(candidateId: CandidateId, what: GoogleReadsWhat): Promise<void> {
    const day = (ports.now?.() ?? new Date()).toISOString().slice(0, 10);
    const key = `google.read_pass:${candidateId}:${what}:client_refused:${day}`;
    let result: Awaited<ReturnType<GoogleReadsPorts["recordLetter"]>>;
    try {
      result = await ports.recordLetter({ candidateId, what, key, why: "client_refused" });
    } catch (error) {
      throw failure(error);
    }
    if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
  }
  // A run that finished but whose steps stopped partway (NS-375): each fault other than an outage
  // is one letter a step a UTC day, so a poll that keeps stopping shows under "Needs your attention" without a new
  // item every 15 minutes, and the pass never reads as a clean run. A letter that can't be
  // recorded fails the pass, so the retry records it (the inbox run is safe to repeat).
  async function reportStops(
    candidateId: CandidateId,
    what: GoogleReadsWhat,
    stops: readonly InboxStop[],
  ): Promise<GoogleReadsPass> {
    if (stops.length === 0) return { ran: true };
    const day = (ports.now?.() ?? new Date()).toISOString().slice(0, 10);
    const stopped: ReadStep[] = [];
    const heldBack: ReadStep[] = [];
    for (const { step, by } of stops) {
      if (CHOSEN_STOPS.has(by)) {
        heldBack.push(step);
        continue;
      }
      stopped.push(step);
      if (OUTAGE_STOPS.has(by)) continue;
      const key = `google.read_pass:${candidateId}:${what}:${step}:stopped:${day}`;
      let result: Awaited<ReturnType<GoogleReadsPorts["recordLetter"]>>;
      try {
        result = await ports.recordLetter({ candidateId, what, key, why: "stopped", step });
      } catch (error) {
        throw failure(error);
      }
      if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
    }
    return {
      ran: true,
      ...(stopped.length > 0 ? { stopped } : {}),
      ...(heldBack.length > 0 ? { heldBack } : {}),
    };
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
            span.setAttribute(
              "northstar.google.outcome",
              !result.ran ? result.why : result.stopped ? "stopped" : "ran",
            );
            if (result.ran && result.stopped) {
              span.setAttribute("northstar.google.stopped", result.stopped.join(","));
            }
            if (result.ran && result.heldBack) {
              span.setAttribute("northstar.google.held_back", result.heldBack.join(","));
            }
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
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordGoogleReadsFailure: scrubbed(
      async (args: {
        candidateId: string;
        what: string;
        key: string;
        why?: string;
      }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const what = readWhat(args.what);
        const why = args.why ?? "failed";
        if (why !== "failed" && why !== "unreadable" && why !== "refused") {
          throw invalid("why is failed, unreadable or refused");
        }
        const result = await ports.recordLetter({ candidateId, what, key: args.key, why });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };
}

export type GoogleReadsActivities = ReturnType<typeof createGoogleReadsActivities>;

// The letter's fields, kept here so the wiring and tests agree.
export const googleReadsLetter = (
  candidateId: CandidateId,
  what: GoogleReadsWhat,
  key: string,
  why: GoogleReadsLetterWhy = "failed",
  step?: ReadStep,
) => ({
  candidateId,
  kind: "google.read_pass" as const,
  subject: `candidate:${candidateId}`,
  reasonCode:
    why === "unreadable"
      ? "grant_unreadable"
      : why === "client_refused"
        ? "client_refused"
        : why === "refused"
          ? `${what}_refused`
          : why === "stopped"
            ? `${what}_${step ?? "run"}_stopped`
            : `${what}_pass_failed`,
  // An unreadable grant, a refusal, a refused client and a stopped step are one try's answer, not
  // an exhausted retry.
  attempts: why === "failed" ? GOOGLE_READS_ATTEMPTS : 1,
  idempotencyKey: key,
});
