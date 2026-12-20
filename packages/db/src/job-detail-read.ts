import type { CandidateId } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { linkedInSources, postingUrl } from "./job-posting-link.js";
import { type CheckSource, isJobPostingClosed, readCheckSources } from "./liveness-write.js";
import { inSpan } from "./resilience-event.js";
import { application, company, job } from "./schema.js";

// One job as its own page shows it (the job queue, slice 1), read-only: the posting's stored
// fields, its newest fit score (the same newest row listJobs shows, by scored time), whether its
// posting is known closed, and its one application. Posting text is untrusted and returned as
// stored: the caller (apps/api jobs.ts) cleans every field before it leaves the API.

export type JobDetail = {
  id: string;
  status: "draft" | "ready";
  title: string | null;
  company: string | null;
  location: string | null;
  remote: "remote" | "hybrid" | "onsite" | null;
  salary: {
    min: number | null;
    max: number | null;
    currency: string | null;
    period: "year" | "month" | "hour" | null;
  };
  description: string | null;
  url: string;
  // The source the liveness pass would check (readCheckSources), or null when it never checks this
  // job (NS-592). Never shown; `url` is the link Paul opens.
  checkSource: CheckSource | null;
  postedAt: Date | null;
  firstSeenAt: Date;
  // Two closed answers in a row (posting liveness, NS-173).
  closed: boolean;
  fit: {
    score: number;
    band: "queue" | "suggest" | "skip";
    reason: string;
    stretch: boolean;
  } | null;
  // The job's one application (a job has at most one), or null.
  application: { id: string; status: string } | null;
};

// Null when the job isn't this candidate's (or doesn't exist).
export async function readJobDetail(
  db: Db,
  candidateId: CandidateId,
  jobId: string,
): Promise<JobDetail | null> {
  return inSpan("db.job.detail_read", {}, async () => {
    const [row] = await db
      .select({
        id: job.id,
        status: job.status,
        title: job.title,
        company: company.name,
        location: job.location,
        remote: job.remote,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        salaryCurrency: job.salaryCurrency,
        salaryPeriod: job.salaryPeriod,
        description: job.description,
        url: job.url,
        linkedInSources,
        postedAt: job.postedAt,
        firstSeenAt: job.firstSeenAt,
      })
      .from(job)
      .leftJoin(company, eq(company.id, job.companyId))
      .where(and(eq(job.candidateId, candidateId), eq(job.id, jobId)));
    if (!row) return null;
    const [fit] = await db
      .select({
        score: fitScore.score,
        band: fitScore.band,
        reason: fitScore.reason,
        stretch: fitScore.stretch,
      })
      .from(fitScore)
      .where(and(eq(fitScore.candidateId, candidateId), eq(fitScore.jobId, jobId)))
      .orderBy(desc(fitScore.scoredAt))
      .limit(1);
    const [app] = await db
      .select({ id: application.id, status: application.status })
      .from(application)
      .where(and(eq(application.candidateId, candidateId), eq(application.jobId, jobId)))
      .limit(1);
    return {
      id: row.id,
      status: row.status as JobDetail["status"],
      title: row.title,
      company: row.company,
      location: row.location,
      remote: row.remote as JobDetail["remote"],
      salary: {
        min: row.salaryMin,
        max: row.salaryMax,
        currency: row.salaryCurrency,
        period: row.salaryPeriod as JobDetail["salary"]["period"],
      },
      description: row.description,
      url: postingUrl(row.url, row.linkedInSources),
      checkSource: (await readCheckSources(db, candidateId, [jobId])).get(jobId) ?? null,
      postedAt: row.postedAt,
      firstSeenAt: row.firstSeenAt,
      closed: await isJobPostingClosed(db, candidateId, jobId),
      fit: fit
        ? {
            score: Number(fit.score),
            band: fit.band as "queue" | "suggest" | "skip",
            reason: fit.reason,
            stretch: fit.stretch,
          }
        : null,
      application: app ?? null,
    };
  });
}
