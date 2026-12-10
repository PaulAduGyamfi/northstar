import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { interviewDetection } from "./interview-schema.js";
import { mailLink } from "./mail-link-schema.js";
import { prepPlanRequest } from "./prep-plan-schema.js";
import { replyDraft } from "./reply-schema.js";
import { application, job } from "./schema.js";

// The stored times To approve orders its cards by (NS-421): read-only, the candidate's own
// requests, times and a score only. Each kind has its own time:
// - a prep plan: when the interview it was filed for starts;
// - an email reply: when the company's email arrived (the link's received time);
// - an application package (either table): when its job was posted, else first seen, and the
//   job's newest fit score.
// A request with none of these is absent. Whether a time is urgent is the caller's rule.
export type RequestUrgencyFacts =
  | { kind: "interview"; at: Date }
  | { kind: "company_wrote"; at: Date }
  | { kind: "posting"; at: Date; fit: number | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function readRequestUrgency(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<Map<string, RequestUrgencyFacts>> {
  // A malformed id is never queried: Postgres would throw on a bad uuid.
  const ids = [...new Set(requestIds.filter((id) => UUID.test(id)))];
  const facts = new Map<string, RequestUrgencyFacts>();
  if (ids.length === 0) return facts;
  const plans = await db
    .select({ requestId: prepPlanRequest.requestId, at: interviewDetection.startsAt })
    .from(prepPlanRequest)
    .innerJoin(
      interviewDetection,
      and(
        eq(interviewDetection.id, prepPlanRequest.detectionId),
        eq(interviewDetection.candidateId, prepPlanRequest.candidateId),
      ),
    )
    .where(
      and(eq(prepPlanRequest.candidateId, candidateId), inArray(prepPlanRequest.requestId, ids)),
    );
  for (const p of plans) facts.set(p.requestId, { kind: "interview", at: p.at });
  const replies = await db
    .select({ requestId: replyDraft.requestId, at: mailLink.receivedAt })
    .from(replyDraft)
    .innerJoin(
      mailLink,
      and(
        eq(mailLink.candidateId, replyDraft.candidateId),
        eq(mailLink.gmailMessageId, replyDraft.gmailMessageId),
      ),
    )
    .where(and(eq(replyDraft.candidateId, candidateId), inArray(replyDraft.requestId, ids)));
  for (const r of replies) facts.set(r.requestId, { kind: "company_wrote", at: r.at });
  const packageRows = [
    ...(await db
      .select({
        requestId: applicationPackage.requestId,
        applicationId: applicationPackage.applicationId,
      })
      .from(applicationPackage)
      .where(
        and(
          eq(applicationPackage.candidateId, candidateId),
          inArray(applicationPackage.requestId, ids),
        ),
      )),
    ...(await db
      .select({
        requestId: genericApplicationPackage.requestId,
        applicationId: genericApplicationPackage.applicationId,
      })
      .from(genericApplicationPackage)
      .where(
        and(
          eq(genericApplicationPackage.candidateId, candidateId),
          inArray(genericApplicationPackage.requestId, ids),
        ),
      )),
  ];
  if (packageRows.length === 0) return facts;
  const jobs = await db
    .select({
      applicationId: application.id,
      jobId: job.id,
      at: sql<Date>`coalesce(${job.postedAt}, ${job.firstSeenAt})`.mapWith(
        (v: Date | string) => new Date(v),
      ),
    })
    .from(application)
    .innerJoin(
      job,
      and(eq(job.id, application.jobId), eq(job.candidateId, application.candidateId)),
    )
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.id, [...new Set(packageRows.map((r) => r.applicationId))]),
      ),
    );
  const jobOf = new Map(jobs.map((j) => [j.applicationId, j]));
  const jobIds = [...new Set(jobs.map((j) => j.jobId))];
  // The newest score per job, by scored time, as the job's page shows it: one row per job.
  const scores =
    jobIds.length === 0
      ? []
      : await db
          .selectDistinctOn([fitScore.jobId], { jobId: fitScore.jobId, score: fitScore.score })
          .from(fitScore)
          .where(and(eq(fitScore.candidateId, candidateId), inArray(fitScore.jobId, jobIds)))
          .orderBy(fitScore.jobId, desc(fitScore.scoredAt));
  const fitOf = new Map<string, number>();
  for (const s of scores) if (!fitOf.has(s.jobId)) fitOf.set(s.jobId, s.score);
  for (const row of packageRows) {
    const j = jobOf.get(row.applicationId);
    if (j === undefined || facts.has(row.requestId)) continue;
    facts.set(row.requestId, { kind: "posting", at: j.at, fit: fitOf.get(j.jobId) ?? null });
  }
  return facts;
}
