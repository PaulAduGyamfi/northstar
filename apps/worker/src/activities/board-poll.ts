import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type {
  AlertConfig,
  BackfillStep,
  DraftStep,
  PassSummary,
  ScoreRun,
} from "@northstar/sources";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { BOARD_POLL_ATTEMPTS } from "../workflows/types.js";
import { BEAT_MS } from "./apply.js";
import { scrubbed } from "./pipeline.js";

// The worker's board poll (NS-294), on the `pipeline` pool: while Paul's `board_poll` setting is on
// (NS-351: read at the start of every pass, else WORKER_BOARD_POLL), one pass reads the watched boards that are due (`pollDue`, the same
// function `jobs run` calls, with the same `source:<ats>` switches, breakers, backoff and
// quarantine), then scores what is new and runs the fresh-job alert pass, as `jobs run` does.
// Off, it does nothing, so a poll left running from earlier reads nothing.

export type BoardPollPorts = {
  // Whether checking the watched companies is on now, read at the start of every pass (NS-351).
  isOn: (candidateId: CandidateId) => Promise<boolean>;
  // The ALERT_* defaults, or null when one is bad: the pass still polls and scores, alerts wait.
  alerts: AlertConfig | null;
  // One pollDue pass over the candidate's due boards.
  poll: (candidateId: CandidateId) => Promise<PassSummary>;
  // One scoring pass (scorePending): every ready job not yet scored for the current preferences.
  // Its result is kept (NS-379): without a resume or search preferences it scores nothing.
  score: (candidateId: CandidateId) => Promise<ScoreRun>;
  // One fresh-job alert pass (alertPass) with the ALERT_* defaults.
  alertPass: (candidateId: CandidateId, defaults: AlertConfig) => Promise<unknown>;
  // An alert pass that threw, by error class: logged, never a failed poll.
  onAlertError: (errorClass: string) => void;
  // Job embeddings after scoring (NS-355), as the `jobs` command runs them: absent when the worker
  // has no OpenAI key. It reads Paul's setting itself each pass and answers what it did; a throw
  // is logged by class, never a failed poll (embeddings are a suggestion step).
  embed?: (candidateId: CandidateId) => Promise<EmbedStep>;
  onEmbedError?: (errorClass: string) => void;
  // Drafts read again with the job-extract route (NS-374 item 32), before scoring so a draft it
  // completes is scored in the same pass: absent when the worker has no Claude key. A throw is
  // logged by class and a step letter, never a failed poll.
  drafts?: (candidateId: CandidateId) => Promise<DraftStep>;
  onDraftsError?: (errorClass: string) => void;
  // Descriptions read again for Workday and SmartRecruiters jobs saved without one (#794 item 30's
  // backfill), before scoring so a filled one is scored now. A throw is logged by class and a step
  // letter a day, never a failed poll.
  backfill?: (candidateId: CandidateId) => Promise<BackfillStep>;
  onBackfillError?: (errorClass: string) => void;
  // Temporal's activity heartbeat (bound by the worker): said at once and every BEAT_MS while a
  // pass runs, so only a worker that died times out, and a timed-out attempt is cancelled rather
  // than left running beside its retry. It carries no detail.
  beat: () => void;
  // A letter for the whole pass (its retries ran out), or for one step after scoring that threw
  // (NS-374 item 25: the alert or embedding pass), which the wiring words by `step`.
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
    step?: StepLetter;
  }) => ReturnType<typeof recordDeadLetter>;
  // A step letter that couldn't be recorded, by error class: logged, never a failed poll.
  onLetterError?: (errorClass: string) => void;
  // The clock for a step letter's UTC day; tests pass their own.
  now?: () => Date;
};

// The steps whose failure is a letter of its own (NS-374 item 25). `save` and `score` (#794 R8)
// are postings a board read that couldn't be saved and jobs that couldn't be scored: each fails
// alone and is tried again, so they are lettered only once they keep failing (FAILING_PASSES).
export type StepLetter = "alert" | "embed" | "drafts" | "save" | "score" | "backfill";

// How many passes in one UTC day must see a posting save or a job score fail before its letter
// (#794 R8). One failure is often a blip the next pass clears; three in a day is a pattern.
export const FAILING_PASSES = 3;

// What the embedding step did: off (Paul's setting), blocked (on, but no threshold yet), failed
// (it threw), stopped (the request was held back or failed: nothing stored, the next pass
// retries), or the counts. Codes and counts only.
export type EmbedStep =
  | { kind: "off" }
  | { kind: "blocked" }
  | { kind: "failed" }
  | { kind: "stopped" }
  | { kind: "ran"; embedded: number; suggested: number };

// Counts only: a pass's result lands in Temporal's history.
export type BoardPollPass =
  | { on: false }
  // Another pass for this candidate is still running in this worker: this one read nothing.
  // Since NS-356 also when another process (`jobs run`) holds the board-poll lease.
  | { on: true; busy: true }
  | {
      on: true;
      boards: number;
      added: number;
      failed: number;
      quarantined: number;
      paused: number;
      alerted: boolean;
      // What scoring did (NS-379): `done`, or why it couldn't run (no resume import, no search
      // preferences; Status names the same), and how many jobs it scored. Codes and a count only.
      scoring: ScoreRun["status"];
      scored: number;
      // Only when the worker can embed (NS-355): what the embedding step did.
      embed?: EmbedStep;
      // Only with a Claude key (NS-374 item 32): what reading drafts again did, or `failed`.
      drafts?: DraftStep | { kind: "failed" };
      // Only when bound (#794 item 30): what reading descriptions again did, or `failed`.
      backfill?: BackfillStep | { kind: "failed" };
      // Postings read but not saved, and jobs not scored, this pass (#794 R8); only when some.
      saveFailed?: number;
      scoreFailed?: number;
    };

// A backfill step that found nothing to read: no job looked at, none held, nothing stopped it.
const idle = (b: BackfillStep | { kind: "failed" }) =>
  b.kind === "ran" && b.tried === 0 && b.paused === 0 && b.stoppedBy === null;

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

// An error's class name only: a database error's message quotes its parameters.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

export function createBoardPollActivities(ports: BoardPollPorts) {
  // Candidates with a pass running in this worker process. A pass that outlives its timeout keeps
  // running (it sends no heartbeat), and Temporal's retry would otherwise start a second pass over
  // the same due boards, doubling each ATS's requests. One worker process runs (single machine), so
  // this in-process guard is enough; `jobs run` in a terminal is a separate process, and the docs
  // say not to run both.
  const running = new Set<CandidateId>();
  // Passes today whose saves or scores failed, per candidate and step (#794 R8): in this process
  // only, so a restart starts counting again, which can only delay a letter, never repeat one (its
  // key holds the day). The day is in the key, so yesterday's counts are simply never read again.
  const failingPasses = new Map<string, number>();
  return {
    async pollBoards(args: { candidateId: string }): Promise<BoardPollPass> {
      const candidateId = candidate(args.candidateId);
      // One span per pass (OBS-001, NS-351): whether it ran and why alerts were skipped, fixed
      // words only; a failure carries its error's class.
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("board_poll.pass", async (span) => {
          try {
            const result = await runPass(candidateId);
            span.setAttribute("northstar.board_poll.on", result.on);
            if (result.on && "busy" in result) span.setAttribute("northstar.board_poll.busy", true);
            if (result.on && "drafts" in result && result.drafts !== undefined) {
              span.setAttribute("northstar.board_poll.drafts", result.drafts.kind);
            }
            if (result.on && "backfill" in result && result.backfill !== undefined) {
              span.setAttribute("northstar.board_poll.backfill", result.backfill.kind);
            }
            if (result.on && "embed" in result && result.embed !== undefined) {
              span.setAttribute("northstar.board_poll.embed", result.embed.kind);
            }
            if (result.on && "alerted" in result) {
              span.setAttribute("northstar.board_poll.alerted", result.alerted);
              // Why scoring did nothing, when it couldn't run (NS-379): a code only.
              span.setAttribute("northstar.board_poll.scoring", result.scoring);
              span.setAttribute("northstar.board_poll.scored", result.scored);
              if (result.saveFailed !== undefined) {
                span.setAttribute("northstar.board_poll.save_failed", result.saveFailed);
              }
              if (result.scoreFailed !== undefined) {
                span.setAttribute("northstar.board_poll.score_failed", result.scoreFailed);
              }
              if (!result.alerted) {
                span.setAttribute(
                  "northstar.board_poll.alerts_skipped",
                  ports.alerts === null ? "bad_alert_setting" : "alert_pass_failed",
                );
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

    // A pass that failed all its attempts (RES-007): one letter per workflow run.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordBoardPollFailure: scrubbed(
      async (args: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const result = await ports.recordLetter({ candidateId, key: args.key });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };

  // The pass itself: the setting first, then the busy guard, then poll, score and alerts.
  async function runPass(candidateId: CandidateId): Promise<BoardPollPass> {
    // A setting that can't be read fails this attempt, as a database error does in the pass.
    let on: boolean;
    try {
      on = await ports.isOn(candidateId);
    } catch (error) {
      throw ApplicationFailure.retryable(errorName(error), "BoardPollFailed");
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
      return await pass(candidateId, ports.alerts);
    } finally {
      clearInterval(handle);
      running.delete(candidateId);
    }
  }

  // One pass: poll, drafts read again, score, then alerts.
  async function pass(
    candidateId: CandidateId,
    alerts: AlertConfig | null,
  ): Promise<BoardPollPass> {
    let summary: PassSummary;
    let scoring: ScoreRun;
    try {
      // One board's failure is that board's result (backoff, quarantine); only a failure of
      // the pass itself, the database say, throws here.
      summary = await ports.poll(candidateId);
      // Another process's pass holds the lease (NS-356): it reads, scores and alerts instead.
      if (summary.busy && summary.boards === 0) return { on: true, busy: true };
    } catch (error) {
      throw ApplicationFailure.retryable(errorName(error), "BoardPollFailed");
    }
    // Before scoring, so a draft it completes is scored now. Never fails the pass.
    const drafts = ports.drafts ? await draftsStep(candidateId, ports.drafts) : undefined;
    // Before scoring too, so a description it reads is scored now. Never fails the pass.
    const backfill = ports.backfill ? await backfillStep(candidateId, ports.backfill) : undefined;
    try {
      // Every pass, not only after new postings: a preference change made in the app re-scores
      // here too (SRC-017), as `jobs run` does. With nothing pending it does nothing.
      scoring = await ports.score(candidateId);
    } catch (error) {
      throw ApplicationFailure.retryable(errorName(error), "BoardPollFailed");
    }
    // After scoring, so a letter never holds the scoring up. Best effort, as every step letter.
    const saveFailed = summary.saveFailed ?? 0;
    const scoreFailed = scoring.status === "done" ? scoring.counts.failed : 0;
    if (saveFailed > 0) await keepsFailing(candidateId, "save");
    if (scoreFailed > 0) await keepsFailing(candidateId, "score");
    let alerted = alerts !== null;
    try {
      // With a bad ALERT_* default there is nothing to alert by: the pass still counts as polled.
      if (alerts !== null) await ports.alertPass(candidateId, alerts);
    } catch (error) {
      // An alert pass never fails the poll (scoreThenAlert's rule): the next pass retries it.
      alerted = false;
      ports.onAlertError(errorName(error));
      await stepLetter(candidateId, "alert");
    }
    // Last, as the `jobs` command does: never fails the pass, and the next pass retries.
    const embed = ports.embed ? await embedStep(candidateId, ports.embed) : undefined;
    return {
      on: true,
      boards: summary.boards,
      added: summary.added,
      failed: summary.failed,
      quarantined: summary.quarantined,
      paused: summary.paused ?? 0,
      alerted,
      scoring: scoring.status,
      scored: scoring.status === "done" ? scoring.counts.jobs : 0,
      ...(embed === undefined ? {} : { embed }),
      ...(drafts === undefined ? {} : { drafts }),
      // Only when it did something, failed or was held: a pass with no gap to read says nothing.
      ...(backfill === undefined || idle(backfill) ? {} : { backfill }),
      ...(saveFailed > 0 ? { saveFailed } : {}),
      ...(scoreFailed > 0 ? { scoreFailed } : {}),
    };
  }

  // One more failing pass today for this step; its letter once the day's count reaches
  // FAILING_PASSES. Later failing passes that day ask again, and the day's key stores one letter.
  async function keepsFailing(candidateId: CandidateId, step: "save" | "score"): Promise<void> {
    const key = `${candidateId}:${step}:${today()}`;
    const count = (failingPasses.get(key) ?? 0) + 1;
    failingPasses.set(key, count);
    // Only today's keys are ever read again: drop the rest so the map stays small.
    for (const old of failingPasses.keys()) if (!old.endsWith(today())) failingPasses.delete(old);
    if (count >= FAILING_PASSES) await stepLetter(candidateId, step);
  }

  function today(): string {
    return (ports.now?.() ?? new Date()).toISOString().slice(0, 10);
  }

  async function draftsStep(
    candidateId: CandidateId,
    drafts: NonNullable<BoardPollPorts["drafts"]>,
  ): Promise<DraftStep | { kind: "failed" }> {
    try {
      return await drafts(candidateId);
    } catch (error) {
      ports.onDraftsError?.(errorName(error));
      await stepLetter(candidateId, "drafts");
      return { kind: "failed" };
    }
  }

  async function backfillStep(
    candidateId: CandidateId,
    backfill: NonNullable<BoardPollPorts["backfill"]>,
  ): Promise<BackfillStep | { kind: "failed" }> {
    try {
      return await backfill(candidateId);
    } catch (error) {
      ports.onBackfillError?.(errorName(error));
      await stepLetter(candidateId, "backfill");
      return { kind: "failed" };
    }
  }

  async function embedStep(
    candidateId: CandidateId,
    embed: NonNullable<BoardPollPorts["embed"]>,
  ): Promise<EmbedStep> {
    try {
      return await embed(candidateId);
    } catch (error) {
      ports.onEmbedError?.(errorName(error));
      await stepLetter(candidateId, "embed");
      return { kind: "failed" };
    }
  }

  // A step after scoring that threw (NS-374 item 25): one letter a step a UTC day, so a step that
  // fails every minute shows under "Needs your attention" once a day instead of only in the log.
  // Best effort: a letter that can't be recorded is logged by class and never fails the poll (the
  // boards were read and scored); the next failing pass tries again.
  async function stepLetter(candidateId: CandidateId, step: StepLetter): Promise<void> {
    const key = `jobs.poll:${candidateId}:${step}_pass_failed:${today()}`;
    try {
      const result = await ports.recordLetter({ candidateId, key, step });
      if (!result.ok) ports.onLetterError?.("InvalidDeadLetter");
    } catch (error) {
      ports.onLetterError?.(errorName(error));
    }
  }
}

export type BoardPollActivities = ReturnType<typeof createBoardPollActivities>;

// The letter's fields (kind, subject, code, attempts), kept here so the wiring and tests agree.
// A step letter (NS-374 item 25) names its step and is one try's answer, not an exhausted retry.
export const boardPollLetter = (candidateId: CandidateId, key: string, step?: StepLetter) => ({
  candidateId,
  kind: "jobs.poll" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: step === undefined ? "poll_pass_failed" : `${step}_pass_failed`,
  attempts: step === undefined ? BOARD_POLL_ATTEMPTS : 1,
  idempotencyKey: key,
});
