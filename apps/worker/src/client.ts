import { err, ok, type Result, type WorkerLoop } from "@northstar/domain";
import {
  type Client,
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdConflictPolicy,
  WorkflowIdReusePolicy,
  WorkflowNotFoundError,
} from "@temporalio/client";
import type { WorkerConfig } from "./config.js";
import { PIPELINE_QUEUE } from "./queues.js";
import type { BoardPollInput } from "./workflows/board-poll.js";
import type { DiscoverySeedInput } from "./workflows/discovery-seed.js";
import { inputProblem } from "./workflows/ending.js";
import type { GoogleReadsInput } from "./workflows/google-reads.js";
import type { GoogleWritesInput } from "./workflows/google-writes.js";
import type { NotifyInput } from "./workflows/notify.js";
import { NOTIFY_WORKFLOW_ID } from "./workflows/notify-wake.js";
import { type PipelineInput, pipelineInputProblem } from "./workflows/pipeline-plan.js";
import type { PostingCheckInput } from "./workflows/posting-check.js";
import type { PrepPlanInput } from "./workflows/prep-plan.js";
import type { ProviderPollInput } from "./workflows/provider-poll.js";
import type { RelayInput } from "./workflows/relay.js";
import type { StarterInput } from "./workflows/starter.js";
import type { SubmissionInput } from "./workflows/submission.js";
import type { SweepInput } from "./workflows/sweep.js";

// Starting the worker's workflows and signalling them (NS-225 slice 2). One submission workflow
// per package round (workflow id `submission:<applicationId>:<packageSha256>`): a retried start
// for the same round starts nothing, while a new round (after Paul rejected a package, or a
// changed one was withdrawn) gets its own run. Temporal refuses a reused id only while it still
// keeps the closed run (the namespace's retention): the Apply Gateway's claim is what stops a
// second submission (RES-006), never this id. The Gate's decision reaches the run as a signal
// (ADR-0001: approvals are signals, never polled). Plain code over a narrow port, tested with a
// fake; `temporalPort` binds it to Temporal's Client.

// What this module needs from Temporal, so tests need no server.
export type TemporalPort = {
  // reject: false when a workflow with this id runs or (within retention) ran. existing: always
  // true, whether it started one or kept the running one (Temporal doesn't say which).
  start(
    workflowType: string,
    options: {
      workflowId: string;
      args: unknown[];
      // reject: never a second run for this id; existing: an already running one is kept.
      reuse: "reject" | "existing";
    },
  ): Promise<{ started: boolean }>;
  // False when no workflow with this id is running.
  signal(workflowId: string, signal: string, args: unknown[]): Promise<{ delivered: boolean }>;
  // True only while a submission workflow with this id runs and still waits for the Gate's
  // decision (its `waiting` query, NS-213 slice 2). A closed run is never queried.
  waiting(workflowId: string): Promise<boolean>;
  // True while Temporal knows a run with this id: running (a submission held back by a pause or
  // its pacing waits, still at awaiting_approval) or closed within retention (NS-286).
  known(workflowId: string): Promise<boolean>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The workflow id of one package round's submission.
export const submissionWorkflowId = (applicationId: string, packageSha256: string): string =>
  `submission:${applicationId}:${packageSha256}`;

const SHA256 = /^[0-9a-f]{64}$/;

// The one stale-claim sweep (NS-220): a fixed id, so starting it again keeps the running one.
export const SWEEP_WORKFLOW_ID = "stale-claim-sweep";

// The one package decision relay (NS-213 slice 2): a fixed id, like the sweep.
export const RELAY_WORKFLOW_ID = "package-signal-relay";
// The one job pipeline starter (NS-280 slice 3).
export const STARTER_WORKFLOW_ID = "job-pipeline-starter";
// The one board poll (NS-294).
export const BOARD_POLL_WORKFLOW_ID = "board-poll";
// The one daily discovery through the public web index (NS-382).
export const DISCOVERY_SEED_WORKFLOW_ID = "discovery-seed";
// The one hourly posting liveness check (#794 item 31).
export const POSTING_CHECK_WORKFLOW_ID = "posting-check";
// The one interview prep planning loop (NS-355 slice 2).
export const PREP_PLAN_WORKFLOW_ID = "prep-plan";
// The one job-data provider poll (NS-527).
export const PROVIDER_POLL_WORKFLOW_ID = "provider-poll";
// The Gmail and Calendar reads with the stored grant (NS-320 slice 3): one workflow per kind.
export const googleReadsWorkflowId = (what: GoogleReadsInput["what"]): string =>
  `google-reads-${what}`;
// The writes with the stored write grant (NS-415 slice 3): one workflow per kind.
export const googleWritesWorkflowId = (what: GoogleWritesInput["what"]): string =>
  `google-writes-${what.replaceAll("_", "-")}`;
// The one handoff notifier (NS-193 slice 3).
// The notifier's id lives with its wake signal (NS-602), which a submission run sends to it.
export { NOTIFY_WORKFLOW_ID };

export type StartError =
  // The input would fail at the workflow's start: ids and the hash only (NS-242).
  | { kind: "InvalidInput"; problem: string }
  // This package round already has (or had) a submission workflow, or (NS-280) this application
  // a pipeline run: nothing was started.
  | { kind: "AlreadyStarted" };

export async function startSubmission(
  port: TemporalPort,
  input: SubmissionInput,
): Promise<Result<{ workflowId: string }, StartError>> {
  const problem = inputProblem(input);
  if (problem !== null) return err({ kind: "InvalidInput", problem });
  const workflowId = submissionWorkflowId(input.applicationId, input.packageSha256);
  const { started } = await port.start("submissionWorkflow", {
    workflowId,
    // Exactly the three fields: nothing else reaches Temporal's history.
    args: [
      {
        candidateId: input.candidateId,
        applicationId: input.applicationId,
        packageSha256: input.packageSha256,
      },
    ],
    reuse: "reject",
  });
  return started ? ok({ workflowId }) : err({ kind: "AlreadyStarted" });
}

// The workflow id of a round started again after Paul's Try again on its letter (NS-385): one
// per letter, beside the round's first run, whose id Temporal refuses while it keeps the closed
// run. The Apply Gateway's claim, not this id, stops a second submission.
export const redriveWorkflowId = (
  applicationId: string,
  packageSha256: string,
  deadLetterId: string,
): string => `${submissionWorkflowId(applicationId, packageSha256)}:redrive:${deadLetterId}`;

// Starts a round again (NS-385), once per letter, with the same three ids, then hands it the
// approval: the run waits for a decision like any round, and the gateway verifies it again. A
// start Temporal refuses (an earlier pass started it) still signals, since that pass may have
// failed before its signal; the run keeps its first decision, so a repeat changes nothing.
export async function startRedrive(
  port: TemporalPort,
  input: SubmissionInput,
  at: { deadLetterId: string; decisionId: string },
): Promise<Result<{ workflowId: string; started: boolean }, StartError | SignalError>> {
  const problem = inputProblem(input);
  if (problem !== null) return err({ kind: "InvalidInput", problem });
  if (!UUID.test(at.deadLetterId) || !UUID.test(at.decisionId)) {
    return err({ kind: "InvalidInput", problem: "deadLetterId and decisionId must be uuids" });
  }
  const workflowId = redriveWorkflowId(input.applicationId, input.packageSha256, at.deadLetterId);
  const { started } = await port.start("submissionWorkflow", {
    workflowId,
    // Exactly the three fields, as for the round's first run.
    args: [
      {
        candidateId: input.candidateId,
        applicationId: input.applicationId,
        packageSha256: input.packageSha256,
      },
    ],
    reuse: "reject",
  });
  const { delivered } = await port.signal(workflowId, "approval", [{ decisionId: at.decisionId }]);
  // Not running: it already ended (or never started): the record still stops another start.
  return delivered ? ok({ workflowId, started }) : err({ kind: "NotRunning" });
}

// The workflow id of one application's pipeline run (NS-280): its package round (rounds opened
// so far) and the UTC day it was started, so a queued application whose run ended (Paul needed, or
// a dead letter) is tried again the next day, once Paul may have added what was missing. Nothing
// moves a rejected application back to `queued` yet (the state machine allows it; no caller does),
// so the round only keeps a later round's run apart when that arrives. A run still retrying at
// midnight can overlap the next day's: the package id and the status moves' keys are the same in
// both, so they file and move once; the loser may record a spare `pipeline.job` letter.
export const pipelineWorkflowId = (applicationId: string, round: number, day: string): string =>
  `pipeline:${applicationId}:${round}:${day}`;

const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

// Starts the job pipeline for one queued application's round, once a day: a second start for the
// same id starts nothing while Temporal keeps the run (its retention). Explicit user retries
// may restart a closed run while atomically sharing any active run under the same ID.
export async function startJobPipeline(
  port: TemporalPort,
  input: PipelineInput,
  at: { round: number; day: string; resumeKey?: string; restartClosed?: boolean },
): Promise<Result<{ workflowId: string }, StartError>> {
  const problem = pipelineInputProblem(input);
  if (problem !== null) return err({ kind: "InvalidInput", problem });
  if (!Number.isInteger(at.round) || at.round < 0) {
    return err({ kind: "InvalidInput", problem: "round must be a whole number" });
  }
  if (!DAY.test(at.day)) return err({ kind: "InvalidInput", problem: "day must be YYYY-MM-DD" });
  const baseId = pipelineWorkflowId(input.applicationId, at.round, at.day);
  const workflowId = at.resumeKey ? `${baseId}:resume:${at.resumeKey}` : baseId;
  const { started } = await port.start("jobPipelineWorkflow", {
    workflowId,
    // Exactly the two ids.
    args: [{ candidateId: input.candidateId, applicationId: input.applicationId }],
    reuse: at.restartClosed ? "existing" : "reject",
  });
  return started ? ok({ workflowId }) : err({ kind: "AlreadyStarted" });
}

export type SignalError =
  | { kind: "InvalidInput"; problem: string }
  // No running submission workflow for this round (never started, or already ended).
  | { kind: "NotRunning" };

// Which package round a signal is for: the run filed for exactly this package.
export type Round = { applicationId: string; packageSha256: string };

async function signal(
  port: TemporalPort,
  round: Round,
  name: string,
  args: unknown[],
): Promise<Result<{ workflowId: string }, SignalError>> {
  if (!UUID.test(round.applicationId)) {
    return err({ kind: "InvalidInput", problem: "applicationId is not a uuid" });
  }
  if (!SHA256.test(round.packageSha256)) {
    return err({ kind: "InvalidInput", problem: "packageSha256 is not a sha-256" });
  }
  const workflowId = submissionWorkflowId(round.applicationId, round.packageSha256);
  const { delivered } = await port.signal(workflowId, name, args);
  return delivered ? ok({ workflowId }) : err({ kind: "NotRunning" });
}

// The Gate approved the package: the decision id the gateway checks again when it acts. The
// workflow keeps the first decision it gets, so a retried signal (Temporal gives each call its
// own request id) changes nothing.
export function signalApproval(
  port: TemporalPort,
  round: Round,
  decisionId: string,
): Promise<Result<{ workflowId: string }, SignalError>> {
  if (!UUID.test(decisionId)) {
    return Promise.resolve(err({ kind: "InvalidInput", problem: "decisionId is not a uuid" }));
  }
  return signal(port, round, "approval", [{ decisionId }]);
}

// The request was withdrawn, or Paul rejected the package: the round's workflow ends as
// withdrawn instead of waiting for ever. A later round gets its own workflow.
export function signalWithdrawn(
  port: TemporalPort,
  round: Round,
): Promise<Result<{ workflowId: string }, SignalError>> {
  return signal(port, round, "withdrawn", []);
}

// Makes sure the stale-claim sweep runs: starts it, or keeps the one already running (Temporal
// doesn't say which). A running sweep keeps the candidate ids it started with, across
// continue-as-new: right for one candidate (Q-02); revisit when there are more.
export async function ensureStaleSweep(port: TemporalPort, input: SweepInput): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("staleClaimSweepWorkflow", {
    workflowId: SWEEP_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Makes sure the package decision relay runs (NS-213 slice 2), like the sweep: started once, the
// running one kept, with the candidate ids it started with.
export async function ensureSignalRelay(port: TemporalPort, input: RelayInput): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("packageSignalRelayWorkflow", {
    workflowId: RELAY_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Makes sure the handoff notifier runs (NS-193 slice 3), like the relay: started once, the running
// one kept. main.ts calls it only while the PUSH_VAPID_* settings are set.
export async function ensureHandoffNotifier(port: TemporalPort, input: NotifyInput): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("handoffNotifyWorkflow", {
    workflowId: NOTIFY_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Makes sure the job pipeline's starter runs (NS-280 slice 3), like the relay. Since NS-319 it runs
// whenever the worker does: each pass reads Paul's setting (stored, else WORKER_JOB_PIPELINE) and
// does nothing while it is off, so turning it on in the app needs no restart.
export async function ensureJobPipelineStarter(
  port: TemporalPort,
  input: StarterInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("jobPipelineStarterWorkflow", {
    workflowId: STARTER_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Starts the one board poll (NS-294), or keeps the one already running.
export async function ensureBoardPoll(port: TemporalPort, input: BoardPollInput): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("boardPollWorkflow", {
    workflowId: BOARD_POLL_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Starts the one daily discovery loop (NS-382), or keeps the one already running.
export async function ensureDiscoverySeed(
  port: TemporalPort,
  input: DiscoverySeedInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("discoverySeedWorkflow", {
    workflowId: DISCOVERY_SEED_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Starts the one hourly posting liveness check (#794 item 31), or keeps the one already running.
export async function ensurePostingCheck(
  port: TemporalPort,
  input: PostingCheckInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("postingCheckWorkflow", {
    workflowId: POSTING_CHECK_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Starts the one job-data provider poll (NS-527), or keeps the one already running.
export async function ensureProviderPoll(
  port: TemporalPort,
  input: ProviderPollInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("providerPollWorkflow", {
    workflowId: PROVIDER_POLL_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Minutes between provider passes: one request a pass spread over the day's cap, never more
// often than hourly (the provider's own advice) or less than daily. 4 a day is every 6 hours.
export function providerPollMinutes(dailyRequests: number): number {
  return Math.min(24 * 60, Math.max(60, Math.ceil((24 * 60) / Math.max(1, dailyRequests))));
}

// Whether the provider's poll may start: `JOB_DATA=on` and a real key (NS-527).
const providerPollReady = (config: Partial<Pick<WorkerConfig, "jobData">>): boolean =>
  config.jobData?.on === true && config.jobData.apiKey !== null;

// Starts the one interview prep planning loop (NS-355 slice 2), or keeps the one already running.
export async function ensurePrepPlan(port: TemporalPort, input: PrepPlanInput): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("prepPlanWorkflow", {
    workflowId: PREP_PLAN_WORKFLOW_ID,
    args: [input],
    reuse: "existing",
  });
}

// Starts one kind of Gmail or Calendar reads (NS-320 slice 3), or keeps the one already running.
export async function ensureGoogleReads(
  port: TemporalPort,
  input: GoogleReadsInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("googleReadsWorkflow", {
    workflowId: googleReadsWorkflowId(input.what),
    args: [input],
    reuse: "existing",
  });
}

// Starts one kind of writes with the stored write grant (NS-415 slice 3), or keeps it running.
export async function ensureGoogleWrites(
  port: TemporalPort,
  input: GoogleWritesInput,
): Promise<void> {
  for (const id of input.candidateIds) {
    if (!UUID.test(id)) throw new Error("candidateIds: every id must be a uuid");
  }
  await port.start("googleWritesWorkflow", {
    workflowId: googleWritesWorkflowId(input.what),
    args: [input],
    reuse: "existing",
  });
}

// The long-running workflows a worker start ensures (NS-294 gathered them from main.ts): the
// stale-claim sweep, the package decision relay, (NS-319) the job pipeline's starter and (NS-351)
// the board poll always, and the handoff notifier only while push is set up.
// Each is started once and kept when already running.
export async function ensureLoops(
  port: TemporalPort,
  config: Pick<WorkerConfig, "push"> &
    Partial<
      Pick<WorkerConfig, "googleReads" | "googleWrites" | "draftingLlm" | "prep" | "jobData">
    >,
  candidateIds: string[],
): Promise<void> {
  await ensureStaleSweep(port, { candidateIds });
  await ensureSignalRelay(port, { candidateIds });
  if (config.push !== null) await ensureHandoffNotifier(port, { candidateIds });
  // Always: its pass reads Paul's setting each time and does nothing while it is off (NS-319).
  await ensureJobPipelineStarter(port, { candidateIds });
  // Always (NS-351): its pass reads Paul's `board_poll` each time and does nothing while it is off,
  // so `jobs run` in a terminal can still poll the boards.
  await ensureBoardPoll(port, { candidateIds });
  // Always (NS-382): its daily pass reads Paul's `discovery_seed` each time (on unless he turned
  // it off) and does nothing while it is off or `source:discovery` is paused.
  await ensureDiscoverySeed(port, { candidateIds });
  // Always (#794 item 31): hourly, it re-checks saved jobs' postings so a closed one leaves the
  // queue. Each job site's `source:<ats>` switch and breaker hold its postings back.
  await ensurePostingCheck(port, { candidateIds });
  // The job-data provider (NS-527): only while JOB_DATA=on with a real key. Each pass's request
  // still passes the client's switch, breaker and daily and monthly caps.
  if (config.jobData && providerPollReady(config)) {
    await ensureProviderPoll(port, {
      candidateIds,
      intervalMinutes: providerPollMinutes(config.jobData.dailyRequests),
    });
  }
  // Gmail and Calendar reads with the stored grant (NS-320 slice 3): only while their client and
  // the vault key are set. Since NS-374 item 38 the inbox runs without a Claude key too: linking,
  // rule-sorted mail, status moves and nudges go ahead, and model sorting and grading wait for a
  // key. Each pass does nothing until Paul connects them in Settings.
  if (config.googleReads) {
    await ensureGoogleReads(port, { candidateIds, what: "interviews" });
    await ensureGoogleReads(port, { candidateIds, what: "inbox" });
  }
  // Interview prep planning (NS-355 slice 2): while the prep settings read. It only plans and
  // files plans with the Gate, from what is stored; it never writes a calendar.
  if (config.prep?.config) await ensurePrepPlan(port, { candidateIds });
  // Approved replies into Gmail drafts and approved prep plans onto Northstar's calendar (NS-415
  // slice 3): only while the writes client and the vault key are set. Each pass does nothing
  // until Paul allows it in Settings, and asks Google nothing while nothing approved waits.
  if (config.googleWrites) {
    await ensureGoogleWrites(port, { candidateIds, what: "gmail_drafts" });
    await ensureGoogleWrites(port, { candidateIds, what: "prep_writes" });
  }
}

// The loops `ensureLoops` leaves unstarted with these settings (the 2026-12-10 click-through):
// the worker records an `off` pass for each at start, so Status says "Off" instead of "Never yet"
// for a loop that can't run until its settings-file values are there. Keep in step with the
// conditions above.
export function loopsNotStarted(
  config: Pick<WorkerConfig, "push"> &
    Partial<Pick<WorkerConfig, "googleReads" | "googleWrites" | "prep" | "jobData">>,
): WorkerLoop[] {
  return [
    ...(providerPollReady(config) ? [] : (["provider_poll"] as const)),
    ...(config.push === null ? (["notify"] as const) : []),
    ...(config.googleReads ? [] : (["google_inbox", "google_interviews"] as const)),
    ...(config.prep?.config ? [] : (["prep_plan"] as const)),
    ...(config.googleWrites ? [] : (["gmail_drafts", "prep_writes"] as const)),
  ];
}

// Whether a package round's submission workflow still waits for its decision.
export function roundWaiting(port: TemporalPort, round: Round): Promise<boolean> {
  return port.waiting(submissionWorkflowId(round.applicationId, round.packageSha256));
}

// gRPC's NOT_FOUND status code.
const GRPC_NOT_FOUND = 5;

// Temporal's "no such workflow". The worker's own client (Context.current().client, over its
// NativeConnection) is marked experimental, with error handling that may differ: a raw gRPC
// NOT_FOUND, or one wrapped as the cause, means the same.
export function isNotFound(error: unknown): boolean {
  if (error instanceof WorkflowNotFoundError) return true;
  const codeOf = (e: unknown): unknown =>
    typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  const cause =
    typeof error === "object" && error !== null ? (error as { cause?: unknown }).cause : undefined;
  return codeOf(error) === GRPC_NOT_FOUND || codeOf(cause) === GRPC_NOT_FOUND;
}

// The port on Temporal's Client: every workflow on the `pipeline` queue (RES-001). Calls use
// the client's own gRPC retries and the connection's timeout; no extra deadline (accepted for
// a local Temporal).
export function temporalPort(client: Client): TemporalPort {
  return {
    async start(workflowType, { workflowId, args, reuse }) {
      try {
        await client.workflow.start(workflowType, {
          taskQueue: PIPELINE_QUEUE,
          workflowId,
          args,
          ...(reuse === "reject"
            ? {
                // No second run for this id while Temporal keeps the closed one.
                workflowIdReusePolicy: WorkflowIdReusePolicy.REJECT_DUPLICATE,
                workflowIdConflictPolicy: WorkflowIdConflictPolicy.FAIL,
              }
            : {
                workflowIdConflictPolicy: WorkflowIdConflictPolicy.USE_EXISTING,
                workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE,
              }),
        });
        return { started: true };
      } catch (error) {
        if (error instanceof WorkflowExecutionAlreadyStartedError) return { started: false };
        throw error;
      }
    },
    async signal(workflowId, name, args) {
      try {
        await client.workflow.getHandle(workflowId).signal(name, ...args);
        return { delivered: true };
      } catch (error) {
        if (isNotFound(error)) return { delivered: false };
        throw error;
      }
    },
    async waiting(workflowId) {
      const handle = client.workflow.getHandle(workflowId);
      try {
        // Described first: querying a closed run would make a worker replay its whole history.
        const described = await handle.describe();
        if (described.status.name !== "RUNNING") return false;
        return (await handle.query<boolean>("waiting")) === true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
    async known(workflowId) {
      try {
        // Describing never queries, so a closed run's history is not replayed.
        await client.workflow.getHandle(workflowId).describe();
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  };
}
