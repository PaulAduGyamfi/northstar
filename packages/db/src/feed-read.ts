import { type CandidateId, FEED_HIDDEN_TYPES, feedLine } from "@northstar/domain";
import { and, asc, desc, eq, gt, inArray, lt, notInArray, type SQL } from "drizzle-orm";
import { answerDraft } from "./answer-draft-schema.js";
import { applicationFit, type JobFit, jobFit } from "./application-fit.js";
import { applicationPackage } from "./application-package-schema.js";
import { applySubmission } from "./apply-schema.js";
import type { Db } from "./db.js";
import { inSpan } from "./resilience-event.js";
import { application, company, domainEvent, job } from "./schema.js";

// The activity feed (OBS-002): a candidate's events newest first, each as one plain sentence.
// Read-only. readFeedAfter serves the app's live feed (NS-153): what's new since the newest line
// shown.

export type FeedItem = {
  // Position in the log: pass the last one shown as `before` to read the next page.
  position: bigint;
  occurredAt: Date;
  type: string;
  actor: string;
  line: string;
  // The event's aggregate id ("job:<id>", "application:<id>", ...): what readFeedNames looks up.
  aggregate: string;
};

export const MAX_FEED_PAGE = 200;

// The columns a feed line is made from.
const columns = {
  position: domainEvent.position,
  occurredAt: domainEvent.occurredAt,
  type: domainEvent.type,
  actor: domainEvent.actor,
  aggregate: domainEvent.aggregate,
  reason: domainEvent.reason,
  payload: domainEvent.payload,
};
type Row = { [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] };

// One event as a feed item. The text comes only from feedLine (db.md).
const toItem = (r: Row): FeedItem => ({
  position: r.position,
  occurredAt: r.occurredAt,
  type: r.type,
  actor: r.actor,
  line: feedLine({ type: r.type, actor: r.actor, reason: r.reason, payload: r.payload }),
  aggregate: r.aggregate,
});

function checkLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FEED_PAGE) {
    throw new RangeError(`feed page size must be 1 to ${MAX_FEED_PAGE}`);
  }
}

// The event types the feed and timelines leave out (NS-432, `FEED_HIDDEN_TYPES`): a handoff's own
// opening repeats the submission's stop line. Exported for the timeline's read.
export const feedShown = (): SQL => notInArray(domainEvent.type, [...FEED_HIDDEN_TYPES]);

export async function readFeed(
  db: Db,
  candidateId: CandidateId,
  page: { before?: bigint; limit: number },
): Promise<FeedItem[]> {
  checkLimit(page.limit);
  return inSpan("feed.read", { "northstar.feed.limit": page.limit }, async (span) => {
    const rows = await db
      .select(columns)
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          page.before === undefined ? undefined : lt(domainEvent.position, page.before),
          feedShown(),
        ),
      )
      .orderBy(desc(domainEvent.position))
      .limit(page.limit);
    span.setAttribute("northstar.feed.items", rows.length);
    return rows.map(toItem);
  });
}

// The lines after a position, oldest first: what a live feed adds on top of what it shows.
export async function readFeedAfter(
  db: Db,
  candidateId: CandidateId,
  page: { after: bigint; limit: number },
): Promise<FeedItem[]> {
  checkLimit(page.limit);
  return inSpan("feed.read_after", { "northstar.feed.limit": page.limit }, async (span) => {
    const rows = await db
      .select(columns)
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          gt(domainEvent.position, page.after),
          feedShown(),
        ),
      )
      .orderBy(asc(domainEvent.position))
      .limit(page.limit);
    span.setAttribute("northstar.feed.items", rows.length);
    return rows.map(toItem);
  });
}

// The job a feed line is about, shown next to the line (NS-189). Null while a draft job lacks it.
// `jobId` lets the app gather one job's lines into one card (NS-318 slice 2a); it is a key only,
// never shown.
export type FeedNames = {
  jobTitle: string | null;
  company: string | null;
  jobId?: string;
  fit?: JobFit;
};

const UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// The aggregate ids that name a job: a job, an application, and since NS-318 slice 2a a submission
// and an approval request, through their application. Anything else, or a malformed id, is never
// queried (a bad uuid would make Postgres throw).
const NAMED = new RegExp(`^(job|application|apply_submission|approval):(${UUID_RE})$`);

// The job title and company behind each named aggregate, from the candidate's own rows only. Read
// at display time, never stored in events or written into a line (db.md). Aggregates without a
// name (other kinds, unknown ids, another candidate's rows, an approval that isn't for an
// application) are absent from the map.
export async function readFeedNames(
  db: Db,
  candidateId: CandidateId,
  aggregates: readonly string[],
  includeFit = false,
): Promise<Map<string, FeedNames>> {
  const ids: Record<string, Set<string>> = {
    job: new Set(),
    application: new Set(),
    apply_submission: new Set(),
    approval: new Set(),
  };
  for (const a of aggregates) {
    const m = NAMED.exec(a);
    if (m?.[1] && m[2]) ids[m[1]]?.add(m[2]);
  }
  return inSpan("feed.names", {}, async (span) => {
    const names = new Map<string, FeedNames>();
    // Which application each submission and approval belongs to, the candidate's own only.
    const viaApplication = new Map<string, string>();
    const submissionIds = [...(ids.apply_submission ?? [])];
    if (submissionIds.length > 0) {
      const rows = await db
        .select({ id: applySubmission.id, applicationId: applySubmission.applicationId })
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, candidateId),
            inArray(applySubmission.id, submissionIds),
          ),
        );
      for (const r of rows) viaApplication.set(`apply_submission:${r.id}`, r.applicationId);
    }
    const requestIds = [...(ids.approval ?? [])];
    if (requestIds.length > 0) {
      // An application package or a drafted answer names its application; other requests don't.
      const packages = await db
        .select({
          id: applicationPackage.requestId,
          applicationId: applicationPackage.applicationId,
        })
        .from(applicationPackage)
        .where(
          and(
            eq(applicationPackage.candidateId, candidateId),
            inArray(applicationPackage.requestId, requestIds),
          ),
        );
      const answers = await db
        .select({ id: answerDraft.requestId, applicationId: answerDraft.applicationId })
        .from(answerDraft)
        .where(
          and(eq(answerDraft.candidateId, candidateId), inArray(answerDraft.requestId, requestIds)),
        );
      for (const r of [...packages, ...answers]) {
        viaApplication.set(`approval:${r.id}`, r.applicationId);
      }
    }
    const jobIds = [...(ids.job ?? [])];
    if (jobIds.length > 0) {
      const rows = await db
        .select({
          id: job.id,
          jobTitle: job.title,
          company: company.name,
          ...(includeFit ? { fit: jobFit } : {}),
        })
        .from(job)
        .leftJoin(company, eq(company.id, job.companyId))
        .where(and(eq(job.candidateId, candidateId), inArray(job.id, jobIds)));
      for (const r of rows) {
        names.set(`job:${r.id}`, {
          jobTitle: r.jobTitle,
          company: r.company,
          jobId: r.id,
          ...(r.fit ? { fit: r.fit } : {}),
        });
      }
    }
    const applicationIds = [...new Set([...(ids.application ?? []), ...viaApplication.values()])];
    if (applicationIds.length > 0) {
      const rows = await db
        .select({
          id: application.id,
          jobId: job.id,
          ...(includeFit ? { fit: applicationFit } : {}),
          jobTitle: job.title,
          company: company.name,
        })
        .from(application)
        .innerJoin(job, eq(job.id, application.jobId))
        .leftJoin(company, eq(company.id, job.companyId))
        .where(
          and(eq(application.candidateId, candidateId), inArray(application.id, applicationIds)),
        );
      const byApplication = new Map(
        rows.map((r) => [
          r.id,
          {
            jobTitle: r.jobTitle,
            company: r.company,
            jobId: r.jobId,
            ...(r.fit ? { fit: r.fit } : {}),
          },
        ]),
      );
      for (const id of ids.application ?? []) {
        const name = byApplication.get(id);
        if (name) names.set(`application:${id}`, name);
      }
      for (const [aggregate, applicationId] of viaApplication) {
        const name = byApplication.get(applicationId);
        if (name) names.set(aggregate, name);
      }
    }
    // How many lines got a name: a count only, never a name (spans carry no job text).
    span.setAttribute("northstar.feed.names", names.size);
    return names;
  });
}
