import type { PipelineWork, RedriveRound, recordDeadLetter } from "@northstar/db";
import { CandidateId, type Result } from "@northstar/domain";
import type { QueueResult } from "@northstar/pipeline";
import { ApplicationFailure } from "@temporalio/common";
import type { SignalError, StartError } from "../client.js";
import type { JobPipelineSetting } from "../features.js";
import type { PipelineInput } from "../workflows/pipeline-plan.js";
import type { SubmissionInput } from "../workflows/submission.js";
import { STARTER_ATTEMPTS } from "../workflows/types.js";
import { scrubbed } from "./pipeline.js";

// The job pipeline's starter pass (NS-280 slice 3), on the `pipeline` pool: while Paul has turned
// the job pipeline on (in the app since NS-319, else WORKER_JOB_PIPELINE), it queues ready jobs in the queue band (queueReadyJobs: at most the daily
// cap, never over APPLY-007's 25), starts a pipeline run for each queued application's round (once
// a UTC day, so one Paul unblocked runs again), and starts the submission run of each open round
// (an edited package's too; once per package hash). Off, it does nothing, so a starter left
// running from earlier queues and starts nothing. Nothing here submits or approves: a submission
// run waits for the Gate's decision, and the Apply Gateway checks it, `auto_apply` and its pacing.

export type StarterPorts = {
  // The setting in effect for this pass (NS-319): Paul's stored value, else the environment's.
  setting: (candidateId: CandidateId) => Promise<JobPipelineSetting>;
  queue: (candidateId: CandidateId, dailyCap: number) => Promise<QueueResult>;
  work: (candidateId: CandidateId) => Promise<PipelineWork>;
  startPipeline: (
    input: PipelineInput,
    at: { round: number; day: string; resumeKey?: string },
  ) => Promise<Result<{ workflowId: string }, StartError>>;
  startSubmission: (input: SubmissionInput) => Promise<Result<{ workflowId: string }, StartError>>;
  // Today's UTC date, YYYY-MM-DD: the pipeline run's day (activities may read a clock).
  today: () => string;
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
  }) => ReturnType<typeof recordDeadLetter>;
  // NS-286: a round's submission run started (or found already started), recorded once.
  recordStart: (candidateId: CandidateId, round: Round) => Promise<void>;
  // Approved rounds that left the open window with no recorded start (readMissedRounds).
  missedRounds: (candidateId: CandidateId) => Promise<Round[]>;
  // Whether Temporal knows the round's submission run (running or closed). A run held back by a
  // pause or its pacing still leaves the application at awaiting_approval, and a run the job
  // pipeline started has no record from the starter: neither is a missed round.
  runKnown: (round: Round) => Promise<boolean>;
  // One letter per missed round (missedRoundLetter); a repeat stores nothing.
  recordMissed: (candidateId: CandidateId, round: Round) => ReturnType<typeof recordDeadLetter>;
  // NS-385: rounds Paul asked to try again (Try again on their letter), not yet started again.
  redriveRounds: (candidateId: CandidateId) => Promise<RedriveRound[]>;
  // Starts one round again under its letter's own id and hands it the approval (startRedrive).
  startRedrive: (
    input: SubmissionInput,
    at: { deadLetterId: string; decisionId: string },
  ) => Promise<Result<{ workflowId: string; started: boolean }, StartError | SignalError>>;
  // Records the restart once (recordRedrive), so the letter is never read again.
  recordRedrive: (candidateId: CandidateId, round: RedriveRound) => Promise<unknown>;
};

type Round = { applicationId: string; packageSha256: string };

// New pipeline runs a pass starts at most; the rest start on later passes, so a backlog doesn't
// put many tailoring and form reads on the pool at once.
export const MAX_PIPELINE_STARTS_PER_PASS = 10;

export type StartPass =
  | { on: false }
  | {
      on: true;
      queue: QueueResult;
      pipelines: { started: number; existing: number };
      submissions: { started: number; existing: number };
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

// One letter per approved round that left the window unstarted (NS-286). The letter's key is the
// round's own, so later passes that see it again store nothing. Failures come back as class names.
async function letterMissedRounds(
  ports: StarterPorts,
  candidateId: CandidateId,
): Promise<string[]> {
  const failures: string[] = [];
  let missed: Round[];
  try {
    missed = await ports.missedRounds(candidateId);
  } catch (error) {
    return [errorName(error)];
  }
  for (const round of missed) {
    try {
      // A run exists after all: record it, so it is never asked about again, and write no
      // letter. A letter's words send Paul to apply by hand, which must never race a live run.
      if (await ports.runKnown(round)) {
        await ports.recordStart(candidateId, round);
        continue;
      }
      const result = await ports.recordMissed(candidateId, round);
      if (!result.ok) failures.push("InvalidLetter");
    } catch (error) {
      failures.push(errorName(error));
    }
  }
  return failures;
}

// Starts each round Paul asked to try again (NS-385), on or off: Try again is his own ask, apart
// from the job pipeline's setting. A run that exists for the letter (started now or by an earlier
// pass, running or ended) is recorded, so the letter is never read again and one Try again starts
// one run. Failures come back as class names.
async function redriveRounds(ports: StarterPorts, candidateId: CandidateId): Promise<string[]> {
  const failures: string[] = [];
  let rounds: RedriveRound[];
  try {
    rounds = await ports.redriveRounds(candidateId);
  } catch (error) {
    return [errorName(error)];
  }
  for (const round of rounds) {
    try {
      const started = await ports.startRedrive(
        {
          candidateId,
          applicationId: round.applicationId,
          packageSha256: round.packageSha256,
        },
        { deadLetterId: round.deadLetterId, decisionId: round.decisionId },
      );
      // Ids read from the database are always well formed, so this can't happen in practice; if it
      // did, the pass would fail every time and its letter would show it.
      if (!started.ok && started.error.kind === "InvalidInput") {
        failures.push("InvalidInput");
        continue;
      }
      // Started and signalled, or a run for this letter already existed: either way, recorded.
      await ports.recordRedrive(candidateId, round);
    } catch (error) {
      // One round's restart failing doesn't stop the others; the next pass tries it again.
      failures.push(errorName(error));
    }
  }
  return failures;
}

export function createStarterActivities(ports: StarterPorts) {
  return {
    async startPipelines(args: { candidateId: string }): Promise<StartPass> {
      const candidateId = candidate(args.candidateId);
      // Read on every pass, so turning it on or off in the app needs no restart. A failed read
      // retries the attempt; it never counts as on.
      let setting: JobPipelineSetting;
      try {
        setting = await ports.setting(candidateId);
      } catch (error) {
        throw ApplicationFailure.retryable(errorName(error), "StepError");
      }
      // Approved rounds no run ever started (NS-286), on or off: once one leaves the open window
      // nothing starts it, so it must be visible. Checked before this pass's starts, which can
      // only start rounds still inside the window.
      const failures: string[] = await letterMissedRounds(ports, candidateId);
      failures.push(...(await redriveRounds(ports, candidateId)));
      if (!setting.on) {
        if (failures.length > 0) {
          throw ApplicationFailure.retryable(
            [...new Set(failures)].join(","),
            "StarterStepsFailed",
          );
        }
        return { on: false };
      }
      let queue: QueueResult;
      try {
        queue = await ports.queue(candidateId, setting.dailyCap);
        // Starting what is already queued goes on even if queueing failed this pass.
      } catch (error) {
        failures.push(errorName(error));
        queue = {
          queued: 0,
          replayed: 0,
          capped: 0,
          missing: 0,
          taken: 0,
          sameCompany: 0,
          cantPrepare: 0,
          tooOld: 0,
          duplicate: 0,
        };
      }
      let work: PipelineWork;
      try {
        work = await ports.work(candidateId);
      } catch (error) {
        throw ApplicationFailure.retryable(errorName(error), "StepError");
      }
      const day = ports.today();
      const pipelines = { started: 0, existing: 0 };
      for (const q of work.toPrepare) {
        if (pipelines.started >= MAX_PIPELINE_STARTS_PER_PASS) break;
        try {
          const started = await ports.startPipeline(
            { candidateId, applicationId: q.applicationId },
            { round: q.rounds, day, ...(q.resumeKey ? { resumeKey: q.resumeKey } : {}) },
          );
          if (started.ok) pipelines.started++;
          else if (started.error.kind === "AlreadyStarted") pipelines.existing++;
          else failures.push("InvalidInput");
        } catch (error) {
          // One application's start failing doesn't stop the others.
          failures.push(errorName(error));
        }
      }
      const submissions = { started: 0, existing: 0 };
      for (const r of work.openRounds) {
        try {
          const started = await ports.startSubmission({
            candidateId,
            applicationId: r.applicationId,
            packageSha256: r.packageSha256,
          });
          if (started.ok) submissions.started++;
          else if (started.error.kind === "AlreadyStarted") submissions.existing++;
          else {
            failures.push("InvalidInput");
            continue;
          }
          // Started now or before: either way a run exists for this round (NS-286). Recording it
          // again on AlreadyStarted heals a record that failed after an earlier start.
          await ports.recordStart(candidateId, r);
        } catch (error) {
          failures.push(errorName(error));
        }
      }
      // After trying everything: the attempt fails (and is retried) with class names only.
      if (failures.length > 0) {
        throw ApplicationFailure.retryable(
          [...new Set(failures)].join(",").slice(0, 200),
          "StarterStepsFailed",
        );
      }
      return { on: true, queue, pipelines, submissions };
    },

    // A pass that failed all its attempts (RES-007): one letter per workflow run.
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordStarterFailure: scrubbed(
      async (args: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(args.candidateId);
        const result = await ports.recordLetter({ candidateId, key: args.key });
        if (!result.ok) throw invalid(`invalid dead letter: ${result.error.field}`);
      },
    ),
  };
}

export type StarterActivities = ReturnType<typeof createStarterActivities>;

// The letter's fields (kind, subject, code, attempts) live with the binding, kept here so the
// wiring and the tests agree.
export const starterLetter = (candidateId: CandidateId, key: string) => ({
  candidateId,
  kind: "pipeline.start" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: "start_pass_failed",
  attempts: STARTER_ATTEMPTS,
  idempotencyKey: key,
});

// An approved round no submission run ever started (NS-286): one letter per round, on its
// application. Attempts is 1: nothing was retried, the round was simply never picked up in time.
export const missedRoundLetter = (candidateId: CandidateId, round: Round) => ({
  candidateId,
  kind: "pipeline.round" as const,
  subject: `application:${round.applicationId}`,
  reasonCode: "round_never_started",
  attempts: 1,
  idempotencyKey: `pipeline.round:${round.applicationId}:${round.packageSha256}`,
});
