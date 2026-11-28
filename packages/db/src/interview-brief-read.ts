import type { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { application, job } from "./schema.js";

// What an interview brief is about (NS-283 slice 3a): the application's job and its company.
// Read-only, the candidate's own application only. Null when the application isn't the
// candidate's, or its job has no company yet (a draft).
export async function readBriefTarget(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ jobId: string; companyId: string } | null> {
  const [row] = await db
    .select({ jobId: job.id, companyId: job.companyId })
    .from(application)
    .innerJoin(
      job,
      and(eq(job.id, application.jobId), eq(job.candidateId, application.candidateId)),
    )
    .where(and(eq(application.candidateId, candidateId), eq(application.id, applicationId)));
  if (!row || row.companyId === null) return null;
  return { jobId: row.jobId, companyId: row.companyId };
}
