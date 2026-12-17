import {
  APPLICATION_STATUSES,
  byHandUrlOf,
  type CandidateId,
  copilotFillAt,
  copilotUrlOf,
  isTerminal,
  type PreparableSource,
  preparableKind,
} from "@northstar/domain";
import { aliasedTable, and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { readDuplicatePairs, readDuplicatesOfApplied } from "./duplicate-hold-read.js";
import { fitScore } from "./fit-schema.js";
import { readClosedJobIds } from "./liveness-write.js";
import { application, domainEvent, job, jobSource } from "./schema.js";

// What the queueing rule reads (NS-280 slice 1, MAT-003, APPLY-001): which ready jobs may become
// a `queued` application, and how many the rule already queued today. Read-only, ids and counts
// only, never a title, company or URL.

// At most this many candidates a pass: a burst of new jobs waits for the next pass.
export const MAX_QUEUE_READ = 50;

// Statuses before closed: an application in one of these is still open (isTerminal's complement).
const OPEN_STATUSES = APPLICATION_STATUSES.filter((s) => !isTerminal(s));

// Jobs at a company Paul already applied to (NS-354): the candidate's jobs with no application of
// their own whose company (the same stored company row) has an open application for another of
// his jobs. The queueing rule leaves them out, so nothing is tailored or sent to a model for them;
// Jobs marks them and Paul's own "Prepare an application" still queues one. Read-only, ids only.
export async function readJobsAtAppliedCompanies(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<Set<string>> {
  const other = aliasedTable(job, "applied_job");
  const rows = await db
    .select({ id: job.id })
    .from(job)
    .where(
      and(
        eq(job.candidateId, candidateId),
        isNotNull(job.companyId),
        sql`not exists (select 1 from ${application} where ${application.candidateId} = ${job.candidateId} and ${application.jobId} = ${job.id})`,
        sql`exists (${db
          .select({ one: sql`1` })
          .from(application)
          .innerJoin(
            other,
            and(eq(other.id, application.jobId), eq(other.candidateId, application.candidateId)),
          )
          .where(
            and(
              eq(application.candidateId, candidateId),
              eq(other.companyId, job.companyId),
              inArray(application.status, OPEN_STATUSES),
            ),
          )})`,
      ),
    );
  return new Set(rows.map((r) => r.id));
}

// The candidate's ready jobs whose newest Fit Score (by scored_at, the alert pass's rule) is in
// the `queue` band, with no application yet, a posting not known closed and (NS-354) no open
// application at the same company, freshest first, and only the freshest job of each company
// (and, given `maxAgeDays`, none older than that: #794 item 31).
export async function readQueueCandidates(
  db: Db,
  candidateId: CandidateId,
  options: QueuePassOptions = {},
): Promise<string[]> {
  return (await readQueuePass(db, candidateId, options)).jobIds;
}

// `mayOpen`: whether the general filler may open a page (the caller's `termsFor`, NS-380), so a job
// whose only page is on a prohibited site is never queued.
// `maxAgeDays` (#794 item 31): a job whose posting date, else first-seen date, is older than this
// many days by the Gate's clock is left out and counted as `tooOld`. An old posting is likely
// filled or closed even before the liveness check says so. Unset, no job is too old.
// `allowsVisit` (NS-477): the terms check alone, for a Copilot page Paul opens himself.
export type QueuePassOptions = {
  mayOpen?: (url: string) => boolean;
  allowsVisit?: (url: string) => boolean;
  maxAgeDays?: number;
};

// The given jobs' sources, as `preparableKind` reads them (NS-380). Read-only, the candidate's own.
async function readSourcesOf(
  db: Db,
  candidateId: CandidateId,
  jobIds: string[],
): Promise<Map<string, PreparableSource[]>> {
  const bySource = new Map<string, PreparableSource[]>();
  if (jobIds.length === 0) return bySource;
  const rows = await db
    .select({
      jobId: jobSource.jobId,
      ats: jobSource.ats,
      url: jobSource.url,
      postingId: jobSource.atsPostingId,
    })
    .from(jobSource)
    .where(and(eq(jobSource.candidateId, candidateId), inArray(jobSource.jobId, jobIds)))
    // Oldest first, as the package step reads them, so both pick the same source.
    .orderBy(jobSource.fetchedAt, jobSource.id);
  for (const r of rows) {
    const list = bySource.get(r.jobId) ?? [];
    list.push({ ats: r.ats, url: r.url, postingId: r.postingId });
    bySource.set(r.jobId, list);
  }
  return bySource;
}

// Which of the given jobs Paul applies to himself, with the extension filling the form (NS-477): a
// by-hand site's posting or a Copilot page (`handApplyUrlOf`), over the same sources in the same
// order as the package step. Jobs says "You'll press Submit". Read-only, ids only.
// `allowsVisit`: the caller's terms check, so a Copilot page on a site whose terms forbid automated
// use (no fill, and the queue leaves it out) is never said to be filled by the extension, nor is
// one the extension may not fill at all (`copilotFillAt`, NS-488: SmartRecruiters).
export async function readPressSubmitJobs(
  db: Db,
  candidateId: CandidateId,
  jobIds: readonly string[],
  allowsVisit: (url: string) => boolean,
): Promise<Set<string>> {
  const ids = [...jobIds];
  const sources = await readSourcesOf(db, candidateId, ids);
  return new Set(
    ids.filter((id) => {
      const list = sources.get(id) ?? [];
      if (byHandUrlOf(list) !== null) return true;
      const page = copilotUrlOf(list);
      return page !== null && copilotFillAt(page) !== null && allowsVisit(page);
    }),
  );
}

// Which of the given jobs no application package can be built for (NS-374 finding 6): the
// queueing rule's own `preparableKind` over the same sources in the same order, with the caller's
// `mayOpen`. Jobs shows why such a strong match never becomes an application. Read-only, ids only.
export async function readCantPrepare(
  db: Db,
  candidateId: CandidateId,
  jobIds: readonly string[],
  options: { mayOpen?: (url: string) => boolean; allowsVisit?: (url: string) => boolean } = {},
): Promise<Set<string>> {
  const ids = [...new Set(jobIds)];
  const sources = await readSourcesOf(db, candidateId, ids);
  return new Set(ids.filter((id) => preparableKind(sources.get(id) ?? [], options) === null));
}

// The same read, with how many queue-band jobs it held back for an open application at their
// company, or for a fresher job at the same company this pass (NS-354), and (NS-380) how many no
// application package can be built for (`preparableKind`: a job site with no package step, such
// as Lever or Workday): those would use a day's slot and then stop for good. The pass's result
// counts both, so a skip is never silent; Paul can still prepare any of them himself.
export async function readQueuePass(
  db: Db,
  candidateId: CandidateId,
  options: QueuePassOptions = {},
): Promise<{
  jobIds: string[];
  sameCompany: number;
  cantPrepare: number;
  tooOld: number;
  duplicate: number;
}> {
  const { maxAgeDays } = options;
  if (maxAgeDays !== undefined && (!Number.isInteger(maxAgeDays) || maxAgeDays < 1)) {
    throw new RangeError("maxAgeDays must be a whole number of at least 1");
  }
  // On the Gate's clock in the same statement, so tests and the database agree on "now".
  const tooOldSql =
    maxAgeDays === undefined
      ? sql<boolean>`false`
      : sql<boolean>`coalesce(${job.postedAt}, ${job.firstSeenAt}) < northstar_gate_now() - make_interval(days => ${maxAgeDays})`;
  const scores = await db
    .select({
      jobId: fitScore.jobId,
      band: fitScore.band,
      companyId: job.companyId,
      // The age rule the queue and alerts use: the posting date, else when it was first seen.
      seen: sql<Date>`case when ${job.backlog} then timestamp with time zone 'epoch' else coalesce(${job.postedAt}, ${job.firstSeenAt}) end`,
      old: tooOldSql,
    })
    .from(fitScore)
    .innerJoin(job, and(eq(job.id, fitScore.jobId), eq(job.candidateId, fitScore.candidateId)))
    .where(
      and(
        eq(fitScore.candidateId, candidateId),
        eq(job.status, "ready"),
        // One application per job (application_one_per_job): a job already applied to is done.
        sql`not exists (select 1 from ${application} where ${application.candidateId} = ${fitScore.candidateId} and ${application.jobId} = ${fitScore.jobId})`,
      ),
    )
    .orderBy(desc(fitScore.scoredAt), desc(fitScore.id));
  // The first row per job is its newest score; a newer score out of the band takes the job out.
  const newest = new Map<
    string,
    { band: string; seen: Date; companyId: string | null; old: boolean }
  >();
  for (const s of scores) if (!newest.has(s.jobId)) newest.set(s.jobId, s);
  const [closed, appliedAt, pairs] = await Promise.all([
    readClosedJobIds(db, candidateId),
    readJobsAtAppliedCompanies(db, candidateId),
    readDuplicatePairs(db, candidateId),
  ]);
  const twins = await readDuplicatesOfApplied(db, candidateId, pairs);
  // Each job's suggested twins, both ways, for the one-per-pair rule below.
  const twinsOf = new Map<string, string[]>();
  for (const [a, b] of pairs) {
    if (!twinsOf.has(a)) twinsOf.set(a, []);
    if (!twinsOf.has(b)) twinsOf.set(b, []);
    twinsOf.get(a)?.push(b);
    twinsOf.get(b)?.push(a);
  }
  const queueBand = [...newest.entries()].filter(
    ([id, s]) => s.band === "queue" && !closed.has(id),
  );
  // Before the other rules, so a stale posting never holds back a fresh one at its company.
  const inBand = queueBand.filter(([, s]) => !s.old);
  const tooOld = queueBand.length - inBand.length;
  // Before the company rule, so a job no package can be built for never holds back a
  // preparable one at the same company.
  const sources = await readSourcesOf(
    db,
    candidateId,
    inBand.map(([id]) => id),
  );
  const open = inBand
    .filter(([id]) => preparableKind(sources.get(id) ?? [], options) !== null)
    .sort(([, a], [, b]) => new Date(b.seen).getTime() - new Date(a.seen).getTime());
  const cantPrepare = inBand.length - open.length;
  // A duplicate of a job Paul already applied to (NS-409): the same role would be tailored, filled
  // in and put to him again. Before the company rule, so it never holds back another job there.
  const fresh = open.filter(([id]) => !twins.has(id));
  let duplicate = open.length - fresh.length;
  // One job per company a pass (NS-354): two new jobs at one company would otherwise both be
  // queued before either has an application. The freshest goes; the rest wait for a later pass,
  // where the first one's application leaves them out.
  const seen = new Set<string>();
  const kept: string[] = [];
  const keptIds = new Set<string>();
  let sameCompany = 0;
  for (const [id, s] of fresh) {
    // Two new copies of one role in a pass (NS-409): the freshest goes, the other waits, and its
    // twin's application leaves it out of later passes.
    if ((twinsOf.get(id) ?? []).some((t) => keptIds.has(t))) {
      duplicate++;
      continue;
    }
    if (appliedAt.has(id) || (s.companyId !== null && seen.has(s.companyId))) {
      sameCompany++;
      continue;
    }
    if (s.companyId !== null) seen.add(s.companyId);
    kept.push(id);
    keptIds.add(id);
  }
  return {
    jobIds: kept.slice(0, MAX_QUEUE_READ),
    sameCompany,
    cantPrepare,
    tooOld,
    duplicate,
  };
}

// How many applications the queueing rule created today (UTC day, by the Gate's clock): the
// candidate's `application.created` events started by Northstar at `queued`, by the system: the
// jobs Paul queued himself (NS-293, actor `user`) never use up the rule's cap. The day starts at
// midnight UTC of northstar_gate_now(), computed in the same statement; the events are stamped by
// the database's now(), the same clock outside tests.
export async function countQueuedToday(db: Db, candidateId: CandidateId): Promise<number> {
  const dayStart = sql`date_trunc('day', northstar_gate_now() at time zone 'UTC') at time zone 'UTC'`;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, "application.created"),
        eq(domainEvent.actor, "system"),
        gte(domainEvent.occurredAt, dayStart),
        sql`${domainEvent.payload} ->> 'startedBy' = 'northstar'`,
        sql`${domainEvent.payload} ->> 'to' = 'queued'`,
      ),
    );
  return row?.n ?? 0;
}
