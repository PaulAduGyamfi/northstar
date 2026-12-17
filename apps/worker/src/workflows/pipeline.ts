import {
  ActivityFailure,
  ApplicationFailure,
  isCancellation,
  patched,
  proxyActivities,
  type RetryPolicy,
  workflowInfo,
} from "@temporalio/workflow";
import type { GenericPrepareActivities } from "../activities/generic-prepare.js";
import type { PipelineActivities } from "../activities/pipeline.js";
import { APPLY_BROWSER_QUEUE, PIPELINE_QUEUE } from "../queues.js";
import { type PipelineInput, type PipelineResult, pipelineInputProblem } from "./pipeline-plan.js";
import { PIPELINE_ATTEMPTS, runPipeline } from "./pipeline-run.js";

// One queued application through the job pipeline (NS-280 slice 2, ADR-0001, ADR-0023): tailor the
// resume, read the Greenhouse form, prepare and file the package with the Approval Gate, then start
// that round's submission workflow, which waits for the Gate's decision as a signal. Paul being
// needed (a missing setting, answer or file) is preparePackage's visible `package.needs_human`; any
// other stop is a dead letter and a failed run. Ids only in history (NS-242). Deterministic:
// activities only; the step order is plain code (runPipeline).

export { PIPELINE_ATTEMPTS };

const nonRetryableErrorTypes = ["InvalidInput"];

// Each step's retries; maximumAttempts comes from PIPELINE_ATTEMPTS, so a letter's count matches.
const retry = (
  step: keyof typeof PIPELINE_ATTEMPTS,
  initialInterval: RetryPolicy["initialInterval"],
  max: RetryPolicy["maximumInterval"],
): RetryPolicy => ({
  initialInterval,
  backoffCoefficient: 2,
  maximumInterval: max,
  maximumAttempts: PIPELINE_ATTEMPTS[step],
  nonRetryableErrorTypes,
});

// Tailoring renders and measures the resume as a PDF.
const { tailorResume } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "2 minutes",
  retry: retry("tailor", "10 seconds", "2 minutes"),
});

// The safe fetcher's own limit is 15 s; a store and the guard's reads on top.
const { readJobForm } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: retry("form", "1 minute", "15 minutes"),
});

// Database work: reads, the Gate request and two status moves.
const { preparePackage } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "2 minutes",
  retry: retry("prepare", "10 seconds", "2 minutes"),
});

// NS-316 slice 8b: the general filler's read and filing, on the browser pool (the visit opens an
// untrusted page, so it runs where submissions run). One page open (60 s; Ashby's 150 s, NS-462), the browser's start
// and WebRTC check, its close (30 s) and the filing, inside 4 minutes. The pipeline step only
// hands it over while sending is on, and a pool that stops meanwhile leaves the task unpicked:
// after 30 minutes it fails for good, and the run's letter says so.
const { prepareGenericPackage } = proxyActivities<GenericPrepareActivities>({
  taskQueue: APPLY_BROWSER_QUEUE,
  startToCloseTimeout: "4 minutes",
  scheduleToStartTimeout: "30 minutes",
  retry: retry("generic", "1 minute", "15 minutes"),
});

// NS-281 slice 3c-2: up to 3 answer-draft model calls (each up to 120 s, retried twice by the
// client) and their filings. One attempt only: a retry overlapping a timed-out attempt would pay for
// the same calls twice and file against a request already open. A timed-out attempt isn't stopped
// (no heartbeat), so it may still file a draft after the run recorded its letter; the draft's id is
// fixed per application and question, so a later run counts it as drafted, never files it twice.
const { draftAnswers } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "20 minutes",
  retry: { maximumAttempts: 1, nonRetryableErrorTypes },
});

// One call to Temporal through the worker's own client.
const { startSubmission } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: retry("start", "10 seconds", "2 minutes"),
});

// The dead letter must land even through a database outage: retried until the database is back,
// at most 5 minutes apart (as the submission's ending is).
const { recordPipelineEnding } = proxyActivities<PipelineActivities>({
  taskQueue: PIPELINE_QUEUE,
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    nonRetryableErrorTypes,
  },
});

export async function jobPipelineWorkflow(input: PipelineInput): Promise<PipelineResult> {
  const problem = pipelineInputProblem(input);
  if (problem !== null) throw ApplicationFailure.nonRetryable(problem, "InvalidInput");
  // Exactly the two ids: nothing else reaches an activity's arguments.
  const args = { candidateId: input.candidateId, applicationId: input.applicationId };
  return runPipeline({
    tailor: () => tailorResume(args),
    form: () => readJobForm(args),
    prepare: () => preparePackage(args),
    // Runs started before the general filler existed replay without it.
    ...(patched("ns-316-generic-producer") ? { generic: () => prepareGenericPackage(args) } : {}),
    // Runs started before slice 8c stop at a filed general filler round, as they did.
    ...(patched("ns-316-generic-submit") ? { startsGeneric: true } : {}),
    // Runs started before the step existed replay without it.
    ...(patched("ns-281-answer-drafts") ? { draft: () => draftAnswers(args) } : {}),
    // Runs started before NS-390 slice 3 stop after the draft step, as they did.
    ...(patched("ns-390-letter-reprepare") ? { reprepare: true } : {}),
    // Runs started before #816 stop after preparing a general filler job once more, as they did.
    ...(patched("ns-390-generic-letter-reprepare") ? { genericReprepare: true } : {}),
    start: (packageSha256) => startSubmission({ ...args, packageSha256 }),
    letter: (reasonCode, attempts) =>
      recordPipelineEnding({ ...args, runId: workflowInfo().runId, reasonCode, attempts }),
    failureOf: (error) => {
      if (isCancellation(error)) return "cancelled";
      return error instanceof ActivityFailure && error.retryState === "MAXIMUM_ATTEMPTS_REACHED"
        ? "exhausted"
        : "failed";
    },
    // A refusal (the Gate's or a status move's) fails the run visibly after its letter.
    stop: (reasonCode) => {
      throw ApplicationFailure.nonRetryable(reasonCode, "PipelineStopped");
    },
  });
}
