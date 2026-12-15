import {
  type CandidateId,
  err,
  isApplicationStatus,
  isTerminal,
  ok,
  type Result,
} from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { isJobPostingClosed } from "./liveness-write.js";
import { createApplication } from "./origin-write.js";
import { application, job } from "./schema.js";

// Paul's own "Queue it" on Jobs (NS-293, APPLY-001): one of his jobs becomes a `queued`
// application, the same status the worker's queueing rule gives (NS-280), so the next pipeline run
// prepares its package and files it with the Gate. Nothing is submitted here.

export type QueueRefusal =
  | { kind: "JobNotFound" }
  | { kind: "LinkedApplication" }
  // A draft has no title or company yet: there is nothing to apply to.
  | { kind: "JobNotReady" }
  // Two closed answers in a row from the ATS (the liveness rule, SRC-010).
  | { kind: "PostingClosed" }
  // The job already has its one application (`application_one_per_job`): still in the pipeline
  // (`open`), or finished (sent, turned down, withdrawn).
  | { kind: "AlreadyApplied"; applicationId: string; open: boolean };

export type Queued = { applicationId: string; replayed: boolean };

// The worker's own key (NS-280), so the queueing rule and Paul can never both create a job's one
// application: two racing calls share it, and one replays the other (createApplication).
export const queueKey = (jobId: string): string => `job:${jobId}:queue`;

const UNIQUE_VIOLATION = "23505";
const codeOf = (error: unknown): unknown =>
  (error as { code?: unknown }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;

// The job's one application as a refusal, or null when it has none. An unknown stored status
// counts as open.
async function existingApplication(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
): Promise<Extract<QueueRefusal, { kind: "AlreadyApplied" }> | null> {
  const [row] = await db
    .select({ id: application.id, status: application.status })
    .from(application)
    .where(and(eq(application.jobId, jobId), eq(application.candidateId, candidateId)));
  if (!row) return null;
  const open = !isApplicationStatus(row.status) || !isTerminal(row.status);
  return { kind: "AlreadyApplied", applicationId: row.id, open };
}

export async function queueJobForUser(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
): Promise<Result<Queued, QueueRefusal>> {
  const [row] = await db
    .select({ status: job.status })
    .from(job)
    .where(and(eq(job.id, jobId), eq(job.candidateId, candidateId)));
  if (!row) return err({ kind: "JobNotFound" });
  if (row.status !== "ready") return err({ kind: "JobNotReady" });
  if (await isJobPostingClosed(db, candidateId, jobId)) return err({ kind: "PostingClosed" });

  const existing = await existingApplication(db, candidateId, jobId);
  if (existing) return err(existing);

  let created: Awaited<ReturnType<typeof createApplication>>;
  try {
    created = await createApplication(db, {
      candidateId,
      jobId,
      status: "queued",
      // Northstar found the job (the origin bucket, INB-007); Paul chose it, so the event is his.
      startedBy: "northstar",
      actor: "user",
      idempotencyKey: queueKey(jobId),
    });
  } catch (error) {
    // Another path created the job's one application at the same moment under another key
    // (`application_one_per_job`): answer with that application, never a second one.
    if (codeOf(error) !== UNIQUE_VIOLATION) throw error;
    const raced = await existingApplication(db, candidateId, jobId);
    if (raced) return err(raced);
    throw error;
  }
  if (created.ok) return ok(created.value);
  if (created.error.kind === "LinkedApplication") return err(created.error);
  if (created.error.kind === "JobNotFound") return err({ kind: "JobNotFound" });
  // The key embeds the job, and the start is a legal one: neither refusal can happen here.
  throw new Error(`queueing a job was refused: ${created.error.kind}`);
}

// Each of the candidate's jobs that has its one application, and whether that application is
// still in the pipeline: the jobs page shows "Prepare an application" only where there is none.
// Jobs also needs the current stage and posting board for exact repeats merged at ingest.
export async function readJobApplications(db: Db, candidateId: CandidateId, includeStage = false) {
  const rows = await db
    .select({
      jobId: application.jobId,
      id: application.id,
      status: application.status,
      ats: job.ats,
    })
    .from(application)
    .innerJoin(job, eq(job.id, application.jobId))
    .where(eq(application.candidateId, candidateId));
  return rows.map((r) => ({
    jobId: r.jobId,
    applicationId: r.id,
    ...(includeStage ? { status: r.status, ats: r.ats } : {}),
    open: !isApplicationStatus(r.status) || !isTerminal(r.status),
  }));
}
