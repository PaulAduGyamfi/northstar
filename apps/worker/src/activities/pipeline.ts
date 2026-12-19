import type {
  JobFormQuestion,
  PipelineState,
  recordDeadLetter,
  SaveJobFormResult,
} from "@northstar/db";
import { CandidateId, type Result } from "@northstar/domain";
import type { BankReport, PrepareResult } from "@northstar/pipeline";
import type { GreenhouseFormRead, PollGuard } from "@northstar/sources";
import { ApplicationFailure, CancelledFailure } from "@temporalio/common";
import type { StartError } from "../client.js";
import { permanentReason } from "../permanent.js";
import {
  type FormStep,
  type PackageStep,
  type PipelineInput,
  pipelineKey,
  refusalCode,
  type StartStep,
  type TailorStep,
} from "../workflows/pipeline-plan.js";
import type { SubmissionInput } from "../workflows/submission.js";

// The job pipeline's activities on the `pipeline` pool (NS-280 slice 2): for one queued
// application, tailor the resume, read the Greenhouse form, prepare and file the package with the
// Gate, then start that round's submission workflow. Each is safe to repeat: the tailor and form
// stores keep unchanged content once, preparePackage replays its Gate request, and a round's
// submission starts once. Nothing here submits: the Apply Gateway does, after the Gate, on its
// own pool. Ports keep the activities testable without a database, network or Temporal.

export type PipelinePorts = {
  state: (candidateId: CandidateId, applicationId: string) => Promise<PipelineState | null>;
  // tailorForJob on the stored profile and job (no toggles): only its kind and refusal reason.
  tailor: (
    candidateId: CandidateId,
    jobId: string,
  ) => Promise<
    { kind: "tailored"; saved: boolean } | { kind: "refused" | "bad_toggle"; reason: string }
  >;
  // The job's first Greenhouse link's board and posting, or null.
  formTarget: (
    candidateId: CandidateId,
    jobId: string,
  ) => Promise<{ board: string; postingId: string } | null>;
  // The stored `source:greenhouse` switch and breaker, as board polling uses them.
  guard: (candidateId: CandidateId) => PollGuard;
  readForm: (t: { board: string; postingId: string }) => Promise<GreenhouseFormRead>;
  saveForm: (
    candidateId: CandidateId,
    jobId: string,
    questions: JobFormQuestion[],
  ) => Promise<SaveJobFormResult>;
  prepare: (candidateId: CandidateId, applicationId: string) => Promise<PrepareResult>;
  // Whether the general filler's browser can run now (NS-316 slice 8b): sending applications is on
  // (Paul's stored apply_browser, else WORKER_APPLY_BROWSER) and WORKER_CHROMIUM_PATH names one.
  genericReady: (candidateId: CandidateId) => Promise<boolean>;
  // The general filler's producer with a read that answers "off", for when no browser can run:
  // it records the `browser_off` or `no_browser` needs-you line (after the same input checks),
  // opening nothing.
  genericOff: (candidateId: CandidateId, applicationId: string) => Promise<PrepareResult>;
  // Banks the answer drafts Paul approved (bankApprovedDrafts), before a package is built, so
  // the package reuses them (NS-281 slice 3c-2). Runs whether drafting is on or off.
  bankAnswers: (candidateId: CandidateId) => Promise<BankReport>;
  // Drafts and files answers for the questions a queued application's package stops at
  // (draftableForApplication, then runAnswerDrafts), or does nothing while WORKER_ANSWER_DRAFTS is
  // off. The questions are read from storage here, so nothing about them enters Temporal's history.
  draftAnswers: (candidateId: CandidateId, applicationId: string) => Promise<void>;
  // Drafts and stores a cover letter for a queued application whose form requires its upload when
  // Paul has none of his own (NS-390 slice 3), or does nothing while his `cover_letters` setting
  // (else WORKER_COVER_LETTERS, else on) is off.
  // "drafted" only when a letter was stored now, so the run prepares the package again.
  draftLetter: (candidateId: CandidateId, applicationId: string) => Promise<"drafted" | "none">;
  start: (input: SubmissionInput) => Promise<Result<{ workflowId: string }, StartError>>;
  recordLetter: (letter: {
    candidateId: CandidateId;
    applicationId: string;
    reasonCode: string;
    attempts: number;
    idempotencyKey: string;
  }) => ReturnType<typeof recordDeadLetter>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const GREENHOUSE = "source:greenhouse";

// Bad input never improves on a retry.
const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

// Ids cross Temporal as JSON: checked again here rather than trusted as branded.
function ids(args: PipelineInput): { candidateId: CandidateId; applicationId: string } {
  const candidateId = CandidateId.safeParse(args.candidateId);
  if (!candidateId.success) throw invalid("candidateId is not a uuid");
  if (!UUID.test(args.applicationId)) throw invalid("applicationId is not a uuid");
  return { candidateId: candidateId.data, applicationId: args.applicationId };
}

export function createPipelineActivities(ports: PipelinePorts) {
  // The tailor and form steps only run before a round opens: once the application is
  // package_ready, a new resume or form would make the crashed round's rerun see changed inputs.
  const queuedJob = async (args: PipelineInput) => {
    const { candidateId, applicationId } = ids(args);
    const state = await ports.state(candidateId, applicationId);
    return state?.status === "queued" ? { candidateId, jobId: state.jobId } : null;
  };

  const steps = {
    async tailorResume(args: PipelineInput): Promise<TailorStep> {
      const queued = await queuedJob(args);
      if (queued === null) return { kind: "skipped" };
      const run = await ports.tailor(queued.candidateId, queued.jobId);
      // No toggles are passed, so bad_toggle can't happen; it reads as a refusal if it ever did.
      return run.kind === "tailored"
        ? { kind: "tailored", saved: run.saved }
        : { kind: "refused", reason: run.reason };
    },

    async readJobForm(args: PipelineInput): Promise<FormStep> {
      const queued = await queuedJob(args);
      if (queued === null) return { kind: "skipped" };
      const target = await ports.formTarget(queued.candidateId, queued.jobId);
      if (target === null) return { kind: "no_source" };
      const guard = ports.guard(queued.candidateId);
      // Held back by Paul's switch or the breaker: no call goes out, and the activity is retried
      // later (the workflow's retry policy), then becomes a dead letter.
      if (!(await guard.isOn(GREENHOUSE))) {
        throw ApplicationFailure.retryable("source:greenhouse is switched off", "HeldBack");
      }
      const decision = await guard.acquire(GREENHOUSE);
      if (!decision.allowed) {
        throw ApplicationFailure.retryable("source:greenhouse breaker is open", "HeldBack");
      }
      const probeToken = decision.probe ? decision.probeToken : null;
      let read: GreenhouseFormRead;
      try {
        read = await ports.readForm(target);
      } catch (error) {
        // The safe fetcher refused Greenhouse's answer (too big, too many redirects) the same way
        // every try (NS-357 slice 2): Greenhouse answered, so its breaker hears success, and the
        // form reads as unreadable at once, so the package step's needs-you line says so now
        // instead of after an hour and a half of retries that get the same answer.
        if (permanentReason(error) === "fetch_refused") {
          await guard.report(GREENHOUSE, { ok: true }, probeToken);
          return { kind: "unreadable" };
        }
        // Greenhouse didn't answer (or its name didn't resolve now): counts against its breaker.
        await guard.report(GREENHOUSE, { ok: false, error: errorName(error) }, probeToken);
        throw error;
      }
      // A 429 or 5xx is Greenhouse failing for now: it counts against the breaker and the attempt
      // is retried, so a passing outage never reads as "no form" (a needs-you line no rerun clears).
      if (read.kind === "unavailable") {
        await guard.report(GREENHOUSE, { ok: false, error: "Unavailable" }, probeToken);
        throw ApplicationFailure.retryable(`greenhouse answered ${read.status}`, "Unavailable");
      }
      // Any other answer, form or not, is Greenhouse answering.
      await guard.report(GREENHOUSE, { ok: true }, probeToken);
      if (read.kind === "unreadable") return { kind: "unreadable" };
      const questions = read.questions;
      const saved = await ports.saveForm(queued.candidateId, queued.jobId, questions);
      return { kind: saved.status };
    },

    async preparePackage(args: PipelineInput): Promise<PackageStep> {
      const { candidateId, applicationId } = ids(args);
      const state = await ports.state(candidateId, applicationId);
      if (state === null) return { kind: "skipped", reason: "not_found" };
      // An earlier run filed this round and stopped before starting its submission: start it.
      // A general filler round (slice 8c) too, named as one.
      if (state.status === "awaiting_approval") {
        if (state.packageKind === "generic" && state.packageSha256 !== null) {
          return { kind: "generic_filed", packageSha256: state.packageSha256 };
        }
        return state.packageSha256 === null
          ? { kind: "stopped", reasonCode: "stored_package_missing" }
          : { kind: "filed", packageSha256: state.packageSha256 };
      }
      // Answers Paul approved since the last run go into the bank first, so this package uses them.
      await ports.bankAnswers(candidateId);
      const prepared = await ports.prepare(candidateId, applicationId);
      if (prepared.kind !== "generic") return packageStep(prepared, "filed");
      // No browser can run now: Paul's visible needs-you line instead of a task no pool takes.
      if (!(await ports.genericReady(candidateId))) {
        return packageStep(await ports.genericOff(candidateId, applicationId), "filed");
      }
      return { kind: "generic" };
    },

    // NS-281 slice 3c-2: after a package stopped for Paul, draft answers for the questions it
    // stopped at. Its own activity, with a timeout that fits the model calls and no retry (a retry
    // overlapping a timed-out attempt would pay for the same calls twice). Drafts then wait in
    // Paul's Queue, and once he approves them the next run's package uses them.
    // NS-390 slice 3: the same step drafts a cover letter first, when the form requires one Paul
    // has no letter for; `letter: "drafted"` tells the run to prepare the package again.
    async draftAnswers(
      args: PipelineInput,
    ): Promise<{ kind: "drafted" | "skipped"; letter?: "drafted" | "none" }> {
      const { candidateId, applicationId } = ids(args);
      const state = await ports.state(candidateId, applicationId);
      if (state?.status !== "queued") return { kind: "skipped" };
      const letter = await ports.draftLetter(candidateId, applicationId);
      await ports.draftAnswers(candidateId, applicationId);
      return { kind: "drafted", letter };
    },

    async startSubmission(args: PipelineInput & { packageSha256: string }): Promise<StartStep> {
      const { candidateId, applicationId } = ids(args);
      if (!SHA256.test(args.packageSha256)) throw invalid("packageSha256 is not a sha-256");
      const started = await ports.start({
        candidateId,
        applicationId,
        packageSha256: args.packageSha256,
      });
      if (started.ok) return { kind: "started" };
      if (started.error.kind === "AlreadyStarted") return { kind: "exists" };
      throw invalid(started.error.problem);
    },

    // The run's dead letter (RES-007): one per run (pipelineKey), ids and codes only.
    async recordPipelineEnding(
      args: PipelineInput & { runId: string; reasonCode: string; attempts: number },
    ): Promise<{ status: "recorded" | "exists" }> {
      const { candidateId, applicationId } = ids(args);
      if (!UUID.test(args.runId)) throw invalid("runId is not a uuid");
      const result = await ports.recordLetter({
        candidateId,
        applicationId,
        reasonCode: args.reasonCode,
        attempts: args.attempts,
        idempotencyKey: pipelineKey(applicationId, args.runId),
      });
      // A malformed letter is a bug in this code, not a passing fault.
      if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      return { status: result.value.status };
    },
  };
  return {
    tailorResume: scrubbed(steps.tailorResume),
    readJobForm: scrubbed(steps.readJobForm),
    preparePackage: scrubbed(steps.preparePackage),
    draftAnswers: scrubbed(steps.draftAnswers),
    startSubmission: scrubbed(steps.startSubmission),
    recordPipelineEnding: scrubbed(steps.recordPipelineEnding),
  };
}

// A producer's answer as the workflow's step: ids and codes only. `filedAs` says which kind of
// round a filed package is (the general filler's is "generic_filed", with its hash since 8c).
export function packageStep(
  prepared: PrepareResult,
  filedAs: "filed" | "generic_filed",
): PackageStep {
  switch (prepared.kind) {
    // An earlier run filed this round before a crash (NS-374 finding 4): start it like a new one,
    // named by the stored round's own kind, never this run's producer.
    case "resumed":
      return prepared.packageKind === "generic"
        ? { kind: "generic_filed", packageSha256: prepared.packageSha256 }
        : { kind: "filed", packageSha256: prepared.packageSha256 };
    case "filed":
      return filedAs === "filed"
        ? { kind: "filed", packageSha256: prepared.packageSha256 }
        : { kind: "generic_filed", packageSha256: prepared.packageSha256 };
    case "needs_human":
      return { kind: "needs_human" };
    case "skipped":
      return { kind: "skipped", reason: prepared.reason };
    case "refused":
      return { kind: "skipped", reason: prepared.reason };
    case "file_refused":
    case "move_refused":
      return { kind: "stopped", reasonCode: refusalCode(prepared.kind, prepared.reason) };
    case "generic":
      return { kind: "generic" };
    // `prepareApplication` builds an Oracle package itself (NS-391 slice 4b): reaching here means
    // `preparePackage` was bound alone, a bug in the wiring, so the run stops visibly.
    case "oracle":
      return { kind: "stopped", reasonCode: "oracle_not_prepared" };
    // The apply host's breaker held the read back: the attempt fails and is retried later (the
    // workflow's retry policy), then becomes a dead letter.
    case "held": {
      const delay = prepared.retryAt ? prepared.retryAt.getTime() - Date.now() : 0;
      throw ApplicationFailure.create({
        message: "the apply host is temporarily unavailable",
        type: "HeldBack",
        ...(delay > 0 ? { nextRetryDelay: delay } : {}),
      });
    }
  }
}

// Temporal keeps an activity's failure (message, stack and cause) in its history, so a raw error
// must never leave: a database error's message quotes its parameters (Paul's resume lines,
// contact details and answers), and a fetch error names hosts and addresses. Our own
// ApplicationFailures (fixed words only) pass; anything else becomes a retryable failure that
// holds the error's class name only, with no cause.
export function scrubbed<A extends unknown[], R>(
  step: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await step(...args);
    } catch (error) {
      // Our own failures keep their fixed wording, and a cancellation stays a cancellation (NS-541:
      // Temporal reports it as cancelled, a pause or a reset, never as a failed step).
      if (error instanceof ApplicationFailure || error instanceof CancelledFailure) throw error;
      throw ApplicationFailure.retryable(errorName(error), "StepError");
    }
  };
}

export type PipelineActivities = ReturnType<typeof createPipelineActivities>;

// An error's class name only, never its message (it may quote a URL).
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";
