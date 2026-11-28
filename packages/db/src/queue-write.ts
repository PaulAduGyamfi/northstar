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

  const [existing] = await db
    .select({ id: application.id, status: application.status })
    .from(application)
    .where(and(eq(application.jobId, jobId), eq(application.candidateId, candidateId)));
  if (existing) {
    // An unknown stored status counts as open.
    const open = !isApplicationStatus(existing.status) || !isTerminal(existing.status);
    return err({ kind: "AlreadyApplied", applicationId: existing.id, open });
  }

  const created = await createApplication(db, {
    candidateId,
    jobId,
    status: "queued",
    // Northstar found the job (the origin bucket, INB-007); Paul chose it, so the event is his.
    startedBy: "northstar",
    actor: "user",
    idempotencyKey: queueKey(jobId),
  });
  if (created.ok) return ok(created.value);
  if (created.error.kind === "JobNotFound") return err({ kind: "JobNotFound" });
  // The key embeds the job, and the start is a legal one: neither refusal can happen here.
  throw new Error(`queueing a job was refused: ${created.error.kind}`);
}

// Each of the candidate's jobs that has its one application, and whether that application is
// still in the pipeline: the jobs page shows "Apply to this job" only where there is none.
// Read-only; ids and a flag.
export async function readJobApplications(
  db: Db,
  candidateId: CandidateId,
): Promise<{ jobId: string; applicationId: string; open: boolean }[]> {
  const rows = await db
    .select({ jobId: application.jobId, id: application.id, status: application.status })
    .from(application)
    .where(eq(application.candidateId, candidateId));
  return rows.map((r) => ({
    jobId: r.jobId,
    applicationId: r.id,
    open: !isApplicationStatus(r.status) || !isTerminal(r.status),
  }));
}
