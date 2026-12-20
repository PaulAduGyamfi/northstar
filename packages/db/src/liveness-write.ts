import { ApplicationId, type ApplicationStatus, type CandidateId } from "@northstar/domain";
import { and, asc, eq, inArray, isNotNull, notExists, or, type SQLWrapper, sql } from "drizzle-orm";
import {
  approvalDecision,
  approvalRequest,
  approvalUndo,
  approvalWithdrawal,
} from "./approval-schema.js";
import { withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { JOB_ADDED_BY_YOU } from "./job-added-write.js";
import { type POSTING_OUTCOMES, postingCheck } from "./liveness-schema.js";
import { providerPostingRemoval } from "./provider-posting-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, domainEvent, job, jobSource } from "./schema.js";
import { transitionApplication } from "./transition-application.js";

// Posting liveness (NS-173 slice 2, SRC-010): which ready jobs are due a re-check, the only writer
// of posting_check, and which jobs are closed. Events carry ids and the ATS, never a URL or title.

export type PostingOutcome = (typeof POSTING_OUTCOMES)[number];
// The ATSes whose single postings can be re-checked through a public API.
export const CHECKABLE_ATS = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;
export type CheckableAts = (typeof CHECKABLE_ATS)[number];

export type JobToCheck = { jobId: string; ats: CheckableAts; url: string };

type JobChecks = {
  // The two newest answers (open or closed), newest last, with the id of the newest one.
  answers: ("open" | "closed")[];
  lastAnswerId: string | null;
  // When the newest answer came.
  lastAnswerAt: Date | null;
  // When the current run of closed answers began (none after the newest open one): a job closed
  // since before the caller's `closedSince` isn't re-checked (NS-426).
  closedSince: Date | null;
  // The newest attempt of any kind, unavailable included: it sets the job's place in line.
  lastAttemptAt: Date;
};

// One mistaken 404 (a renamed board, a region the API doesn't serve) mustn't close a job, so a job
// is closed only when its two newest answers are both closed. Unavailable attempts are skipped.
const isClosed = (answers: readonly string[]) =>
  answers.length === 2 && answers.every((a) => a === "closed");

async function readChecks(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  // One id, a list, a query of ids (a board's jobs, NS-426), or every job when absent.
  jobs?: string | readonly string[] | SQLWrapper,
): Promise<Map<string, JobChecks>> {
  // Only what decides a job's state (NS-426): its newest attempt of any kind and its two newest
  // answers, ranked in the database, so a pass never pulls every check ever stored.
  const ranked = db
    .select({
      id: postingCheck.id,
      jobId: postingCheck.jobId,
      outcome: postingCheck.outcome,
      at: postingCheck.checkedAt,
      position: postingCheck.position,
      anyRank:
        sql<number>`row_number() over (partition by ${postingCheck.jobId} order by ${postingCheck.position} desc)`.as(
          "any_rank",
        ),
      answerRank:
        sql<number>`row_number() over (partition by ${postingCheck.jobId}, ${postingCheck.outcome} = 'unavailable' order by ${postingCheck.position} desc)`.as(
          "answer_rank",
        ),
      // The job's newest `open` answer, which ends any closed run before it.
      lastOpen: sql<
        string | null
      >`max(case when ${postingCheck.outcome} = 'open' then ${postingCheck.position} end) over (partition by ${postingCheck.jobId})`.as(
        "last_open",
      ),
    })
    .from(postingCheck)
    .where(
      and(
        eq(postingCheck.candidateId, candidateId),
        jobs === undefined
          ? undefined
          : typeof jobs === "string"
            ? eq(postingCheck.jobId, jobs)
            : inArray(postingCheck.jobId, jobs),
      ),
    )
    .as("ranked");
  // When the job's current run of closed answers began: its first `closed` answer after its newest
  // `open` one. Weekly re-checks of a closed job keep adding closed answers, so a job's newest
  // answer says nothing about how long it has been closed; this does.
  const run = db
    .select({
      id: ranked.id,
      jobId: ranked.jobId,
      outcome: ranked.outcome,
      at: ranked.at,
      position: ranked.position,
      anyRank: ranked.anyRank,
      answerRank: ranked.answerRank,
      closedSince: sql<
        string | null
      >`min(case when ${ranked.outcome} = 'closed' and ${ranked.position} > coalesce(${ranked.lastOpen}, 0) then ${ranked.at} end) over (partition by ${ranked.jobId})`.as(
        "closed_since",
      ),
    })
    .from(ranked)
    .as("run");
  const rows = await db
    .select({
      id: run.id,
      jobId: run.jobId,
      outcome: run.outcome,
      at: run.at,
      anyRank: run.anyRank,
      closedSince: run.closedSince,
    })
    .from(run)
    .where(
      or(
        eq(run.anyRank, 1),
        and(sql`${run.outcome} <> 'unavailable'`, sql`${run.answerRank} <= 2`),
      ),
    )
    // Oldest first, as the full read was: each job's answers end with its newest.
    .orderBy(asc(run.position));
  const checks = new Map<string, JobChecks>();
  for (const r of rows) {
    const c = checks.get(r.jobId) ?? {
      answers: [],
      lastAnswerId: null,
      lastAnswerAt: null,
      closedSince: r.closedSince === null ? null : new Date(r.closedSince),
      lastAttemptAt: r.at,
    };
    if (Number(r.anyRank) === 1) c.lastAttemptAt = r.at;
    if (r.outcome === "open" || r.outcome === "closed") {
      c.answers = [...c.answers, r.outcome as "open" | "closed"].slice(-2);
      c.lastAnswerId = r.id;
      c.lastAnswerAt = r.at;
    }
    checks.set(r.jobId, c);
  }
  return checks;
}

// A source the liveness pass may check: one the ATS's own API served, of a checkable ATS, with its
// posting id. Shared by the pass and by Jobs' "can't confirm it's still open" (NS-592), so the two
// never disagree about which jobs are checked.
const checkableSource = (candidateId: CandidateId) =>
  and(
    eq(jobSource.candidateId, candidateId),
    eq(jobSource.method, "ats_api"),
    inArray(jobSource.ats, [...CHECKABLE_ATS]),
    isNotNull(jobSource.atsPostingId),
  );

export type CheckSource = { ats: CheckableAts; url: string };

// Each job's source the pass would check: the first such source saved (as readJobsToCheck picks
// it). A job with none is never checked. Read-only; the given jobs only, or all of the candidate's.
export async function readCheckSources(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobIds?: readonly string[],
): Promise<Map<string, CheckSource>> {
  const rows = await db
    .select({ jobId: jobSource.jobId, ats: jobSource.ats, url: jobSource.url })
    .from(jobSource)
    .where(
      and(
        checkableSource(candidateId),
        jobIds === undefined ? undefined : inArray(jobSource.jobId, [...jobIds]),
      ),
    )
    .orderBy(asc(jobSource.fetchedAt), asc(jobSource.id));
  const first = new Map<string, CheckSource>();
  for (const r of rows) {
    if (!first.has(r.jobId)) first.set(r.jobId, { ats: r.ats as CheckableAts, url: r.url });
  }
  return first;
}

// Ready jobs with a source the ATS's API served (an unlisted Ashby posting or an EU Lever one read
// from its page isn't on the API, so "absent" would mean nothing), whose newest attempt is older
// than `checkedBefore`, or older than `closedCheckedBefore` for a closed job (a wrong closure can
// still come back). Never-tried first, then the oldest attempt; at most `limit`.
export async function readJobsToCheck(
  db: Db,
  candidateId: CandidateId,
  input: { checkedBefore: Date; closedCheckedBefore: Date; closedSince: Date; limit: number },
): Promise<JobToCheck[]> {
  const sources = await db
    .select({ jobId: jobSource.jobId, ats: jobSource.ats, url: jobSource.url })
    .from(jobSource)
    .innerJoin(job, eq(job.id, jobSource.jobId))
    .where(and(checkableSource(candidateId), eq(job.status, "ready")))
    .orderBy(asc(jobSource.fetchedAt), asc(jobSource.id));
  const checks = await readChecks(db, candidateId);
  const seen = new Set<string>();
  const due: (JobToCheck & { lastAt: number })[] = [];
  for (const s of sources) {
    // One source per job: the first one saved.
    if (seen.has(s.jobId)) continue;
    seen.add(s.jobId);
    const c = checks.get(s.jobId);
    const closed = c !== undefined && isClosed(c.answers);
    // Closed since before the cutoff (CLOSED_RECHECK_DAYS): no longer re-checked (NS-426), so closed
    // jobs never take a pass's slots for good. Counted from the run's first closed answer, so a
    // wrong closure has had about four weekly re-checks to come back.
    if (closed && c.closedSince !== null && c.closedSince < input.closedSince) continue;
    const cutoff = closed ? input.closedCheckedBefore : input.checkedBefore;
    if (c && c.lastAttemptAt >= cutoff) continue;
    due.push({
      jobId: s.jobId,
      ats: s.ats as CheckableAts,
      url: s.url,
      lastAt: c?.lastAttemptAt.getTime() ?? 0,
    });
  }
  return due
    .sort((a, b) => a.lastAt - b.lastAt)
    .slice(0, input.limit)
    .map(({ jobId, ats, url }) => ({ jobId, ats, url }));
}

// Stores one attempt. A job that turns closed (its second closed answer in a row) gets one
// `job.closed` event; a closed job that answers open again gets one `job.reopened`.
export async function recordPostingCheck(
  db: Db,
  // The ATS goes on the closed and reopened events only; a board's listing (NS-426) may be HN's.
  input: {
    candidateId: CandidateId;
    jobId: string;
    ats: string | null;
    outcome: PostingOutcome;
    // A board's listing (NS-426): a closed answer within this long of the job's last closed one
    // stores nothing, checked inside the transaction so two passes at once can't both count.
    closedGap?: { ms: number; now: Date };
  },
): Promise<{ closedNow: boolean; reopenedNow: boolean; skipped?: true }> {
  return inSpan(
    "job.posting_check",
    { "northstar.job.id": input.jobId, "northstar.posting.outcome": input.outcome },
    (span) =>
      db.transaction(async (tx) => {
        const before = (await readChecks(tx, input.candidateId, input.jobId)).get(input.jobId);
        const answers = before?.answers ?? [];
        const gap = input.closedGap;
        if (
          gap &&
          input.outcome === "closed" &&
          answers.at(-1) === "closed" &&
          before?.lastAnswerAt != null &&
          gap.now.getTime() - before.lastAnswerAt.getTime() < gap.ms
        ) {
          return { closedNow: false, reopenedNow: false, skipped: true as const };
        }
        const [row] = await tx
          .insert(postingCheck)
          .values({ candidateId: input.candidateId, jobId: input.jobId, outcome: input.outcome })
          .returning({ id: postingCheck.id, checkedAt: postingCheck.checkedAt });
        if (!row) throw new Error("posting_check insert returned no row");
        const wasClosed = isClosed(answers);
        const closedNow = input.outcome === "closed" && answers.at(-1) === "closed" && !wasClosed;
        const reopenedNow = input.outcome === "open" && wasClosed;
        if (closedNow || reopenedNow) {
          const type = closedNow ? "job.closed" : "job.reopened";
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `job:${input.jobId}`,
            type,
            actor: "system",
            // Fixed words only: no title, company or URL.
            reason: closedNow
              ? "A saved job's posting has closed; it leaves scoring"
              : "A saved job's posting is open again; it's scored again",
            payload: { jobId: input.jobId, ats: input.ats },
            // Keyed by the answer before this one: two passes racing write the event once.
            idempotencyKey: `${type}:${input.jobId}:${before?.lastAnswerId ?? "none"}`,
            at: row.checkedAt,
          });
        }
        return { closedNow, reopenedNow };
      }),
  );
}

// A board's own listing as a closure signal (NS-426, SRC-010). A board that answered in full
// lists every open posting it has, so a saved job of that board that the listing leaves out has
// closed. One answer per job a call, under the same two-in-a-row rule as the API check, with two
// guards: the two closed answers must be at least `minClosedGapMs` apart (one bad listing, or two
// polls ten minutes apart, never close a job), and a job seen again after one closed answer gets an
// `open` answer, so the next miss starts over. A job is the board's only when every source of it is
// under `postingPrefix` (a job also posted elsewhere is left to that source), and a job is seen when
// one of its links, or its ATS posting id, is in the listing.
export const LISTING_WRITES_PER_CALL = 200;

export async function recordBoardListing(
  db: Db,
  input: {
    candidateId: CandidateId;
    // The watch's kind, for the events; the job sources' own `ats` is checked against `atsIds`.
    ats: string;
    postingPrefix: string;
    seen: { urls: ReadonlySet<string>; atsIds: ReadonlySet<string> };
    minClosedGapMs: number;
    now: Date;
  },
): Promise<{ closed: number; reopened: number; marked: number; failed: number }> {
  const like = `${input.postingPrefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  // The ready jobs with a source under the prefix, as a subquery, never a list of ids.
  const boardJobs = db
    .select({ id: job.id })
    .from(job)
    .innerJoin(jobSource, eq(jobSource.jobId, job.id))
    .where(
      and(
        eq(job.candidateId, input.candidateId),
        eq(job.status, "ready"),
        sql`${jobSource.url} like ${like}`,
        // Never a job Paul added himself: its posting may be unlisted (an Ashby page read from
        // its JSON-LD, a link the list API doesn't show), so absent would mean nothing.
        notExists(
          db
            .select({ one: sql`1` })
            .from(domainEvent)
            .where(
              and(
                eq(domainEvent.candidateId, input.candidateId),
                eq(domainEvent.type, JOB_ADDED_BY_YOU),
                eq(domainEvent.aggregate, sql`'job:' || ${job.id}`),
              ),
            ),
        ),
      ),
    );
  // Every source of each of them, to tell a job that is this board's alone.
  const rows = await db
    .select({
      jobId: jobSource.jobId,
      url: jobSource.url,
      ats: jobSource.ats,
      atsPostingId: jobSource.atsPostingId,
      method: jobSource.method,
    })
    .from(jobSource)
    .where(and(eq(jobSource.candidateId, input.candidateId), inArray(jobSource.jobId, boardJobs)));
  const sources = new Map<
    string,
    { url: string; ats: string | null; atsPostingId: string | null; method: string }[]
  >();
  for (const { jobId, ...source } of rows) {
    const list = sources.get(jobId) ?? [];
    list.push(source);
    sources.set(jobId, list);
  }
  // Only this board's jobs' checks: a poll a minute must not rank every check ever stored.
  const checks = await readChecks(db, input.candidateId, boardJobs);
  const result = { closed: 0, reopened: 0, marked: 0, failed: 0 };
  let writes = 0;
  for (const [jobId, list] of sources) {
    // The board's alone, and every link read from the ATS's own list API (as readJobsToCheck
    // asks): a page saved from its JSON-LD, the model or pasted text may be one the list never shows.
    if (!list.every((s) => s.url.startsWith(input.postingPrefix) && s.method === "ats_api"))
      continue;
    const seen = list.some(
      (s) =>
        input.seen.urls.has(s.url) ||
        (s.ats === input.ats && s.atsPostingId !== null && input.seen.atsIds.has(s.atsPostingId)),
    );
    const c = checks.get(jobId);
    const lastClosed = c?.answers.at(-1) === "closed";
    let outcome: PostingOutcome | null = null;
    if (seen) {
      // Seen after a closed answer: open again, so a later miss counts from one.
      if (lastClosed) outcome = "open";
    } else if (!(c && isClosed(c.answers))) {
      const recent =
        lastClosed &&
        c?.lastAnswerAt != null &&
        input.now.getTime() - c.lastAnswerAt.getTime() < input.minClosedGapMs;
      if (!recent) outcome = "closed";
    }
    if (outcome === null) continue;
    if (writes >= LISTING_WRITES_PER_CALL) break;
    writes++;
    try {
      const r = await recordPostingCheck(db, {
        candidateId: input.candidateId,
        jobId,
        ats: input.ats,
        outcome,
        closedGap: { ms: input.minClosedGapMs, now: input.now },
      });
      if (r.skipped) continue;
      if (r.closedNow) result.closed++;
      else if (r.reopenedNow) result.reopened++;
      else result.marked++;
    } catch {
      // Our database: this job is judged again on the board's next complete read.
      result.failed++;
    }
  }
  return result;
}

// Whether one job's two newest answers both found its posting closed (NS-293: Paul's "Queue it"),
// or a provider took its posting down (NS-515).
// `checksOnly` leaves takedowns out: for the Apply Gateway, which refuses only a posting the
// employer closed (a takedown hides the provider's copy; the employer's posting may still be live).
export async function isJobPostingClosed(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobId: string,
  options: { checksOnly?: boolean } = {},
): Promise<boolean> {
  if (!options.checksOnly && (await readProviderRemovedJobIds(db, candidateId, [jobId])).size > 0) {
    return true;
  }
  const c = (await readChecks(db, candidateId, jobId)).get(jobId);
  return c !== undefined && isClosed(c.answers);
}

// The jobs whose two newest answers both found the posting closed, and (NS-515) the jobs whose
// provider posting was taken down or pruned: every reader that leaves closed jobs out leaves
// those out too, so a takedown stops showing the posting everywhere at once. `checksOnly` leaves
// takedowns out, for withdrawClosedApplications: a takedown never withdraws an application (its
// `posting_closed` line would be false, and a withdrawal can't be undone).
export async function readClosedJobIds(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobIds?: readonly string[],
  options: { checksOnly?: boolean } = {},
): Promise<Set<string>> {
  if (jobIds?.length === 0) return new Set();
  const checks = await readChecks(db, candidateId, jobIds);
  const closed = new Set([...checks].filter(([, c]) => isClosed(c.answers)).map(([id]) => id));
  if (options.checksOnly) return closed;
  for (const id of await readProviderRemovedJobIds(db, candidateId, jobIds)) closed.add(id);
  return closed;
}

// Jobs with a provider_posting_removal row (any reason) whose every source is a provider's, the
// candidate's own only. A job also found another way (Paul's link, a board poll) stays open: the
// takedown is about the provider's copy, and closing it would withdraw an application Paul
// started from his own find.
async function readProviderRemovedJobIds(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  jobIds?: readonly string[],
): Promise<Set<string>> {
  const otherSource = db
    .select({ one: sql`1` })
    .from(jobSource)
    .where(
      and(
        eq(jobSource.candidateId, candidateId),
        eq(jobSource.jobId, providerPostingRemoval.jobId),
        sql`${jobSource.method} <> 'provider'`,
      ),
    );
  const rows = await db
    .select({ jobId: providerPostingRemoval.jobId })
    .from(providerPostingRemoval)
    .where(
      and(
        eq(providerPostingRemoval.candidateId, candidateId),
        jobIds ? inArray(providerPostingRemoval.jobId, [...jobIds]) : undefined,
        notExists(otherSource),
      ),
    );
  return new Set(rows.map((r) => r.jobId));
}

// The statuses an application can leave the pipeline from when its posting closes (NS-218): it
// hasn't gone out. From submitting on, a run may be in the browser or it already went out, so
// it is left alone.
const BEFORE_SUBMISSION: readonly ApplicationStatus[] = [
  "discovered",
  "scored",
  "queued",
  "package_ready",
  "awaiting_approval",
];

// Moves every application whose job is closed and that hasn't gone out to `withdrawn`, through
// transitionApplication, with the reason code `posting_closed` (SRC-010). Safe to repeat: one key
// per application, and a withdrawn one is no longer listed. One failing application (a status
// that changed meanwhile, Postgres) is counted and never stops the others.
export async function withdrawClosedApplications(
  db: Db,
  candidateId: CandidateId,
  now?: Date,
): Promise<{ withdrawn: number; failed: number }> {
  const closed = await readClosedJobIds(db, candidateId, undefined, { checksOnly: true });
  if (closed.size === 0) return { withdrawn: 0, failed: 0 };
  const open = await db
    .select({ id: application.id, status: application.status })
    .from(application)
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.jobId, [...closed]),
        inArray(application.status, [...BEFORE_SUBMISSION]),
      ),
    )
    .orderBy(asc(application.createdAt), asc(application.id));
  let withdrawn = 0;
  let failed = 0;
  for (const a of open) {
    try {
      const moved = await transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(a.id),
        from: a.status as ApplicationStatus,
        to: "withdrawn",
        actor: "system",
        // Fixed words only: no title, company or URL.
        reason: "The job's posting closed before the application went out",
        inputsSummary: "",
        links: [],
        reasonCode: "posting_closed",
        // Withdrawn is final, so one key per application is enough.
        idempotencyKey: `application:${a.id}:posting_closed`,
        ...(now === undefined ? {} : { now }),
      });
      if (moved.ok) withdrawn++;
      else failed++;
    } catch {
      failed++;
    }
  }
  // Then close the Gate requests those applications can never use (NS-239), including any left by
  // an earlier pass or a run that stopped between the two steps.
  // `failed` counts these too: an application that couldn't be moved, or a request that couldn't
  // be closed. A failed read here counts once and never hides the moves already made.
  let requestsFailed = 0;
  try {
    requestsFailed = (await closeRequestsOfWithdrawn(db, candidateId, closed)).failed;
  } catch {
    requestsFailed = 1;
  }
  return { withdrawn, failed: failed + requestsFailed };
}

// The open application_package requests of every withdrawn application on a closed job, closed
// through the Gate's own write path as the system (`posting_closed`). A request is found from the
// application's own package rounds, so nothing else is touched. Each closure writes its
// approval.withdrawn event; a repeat finds nothing open.
async function closeRequestsOfWithdrawn(
  db: Db,
  candidateId: CandidateId,
  closedJobs: ReadonlySet<string>,
): Promise<{ closed: number; failed: number }> {
  const apps = await db
    .select({ id: application.id })
    .from(application)
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.jobId, [...closedJobs]),
        eq(application.status, "withdrawn"),
      ),
    );
  if (apps.length === 0) return { closed: 0, failed: 0 };
  // Only applications withdrawn because the posting closed (NS-218's move key), never one Paul
  // withdrew himself or one that had already gone out.
  const movedForClosure = await db
    .select({ aggregate: domainEvent.aggregate })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        inArray(
          domainEvent.idempotencyKey,
          apps.map((a) => `application:${a.id}:posting_closed`),
        ),
      ),
    );
  const closedApps = movedForClosure.map((e) => e.aggregate);
  if (closedApps.length === 0) return { closed: 0, failed: 0 };
  const open = (await openPackageRequestIds(db, candidateId, closedApps)).map((id) => ({ id }));
  let closedCount = 0;
  let failed = 0;
  for (const r of open) {
    try {
      const w = await withdrawApproval(db, { candidateId, requestId: r.id, by: "system" });
      if (w.ok) closedCount++;
      // Closed by someone else in the meantime: nothing left to do.
      else if (w.error.kind !== "AlreadyClosed") failed++;
    } catch {
      failed++;
    }
  }
  return { closed: closedCount, failed };
}

// The open application_package requests of these applications (`application:<id>` aggregates):
// each found from the application's own package rounds (its round-opening move keys) or, for a
// general filler package (NS-316), its own stored row, and neither withdrawn nor closed by a live
// rejection. Used to close what a withdrawn application can never use (NS-239, NS-405).
export async function openPackageRequestIds(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  appAggregates: readonly string[],
): Promise<string[]> {
  if (appAggregates.length === 0) return [];
  // Each round-opening move's key names its package: application:<id>:package:<uuid>:package_ready.
  const keys = await db
    .select({ key: domainEvent.idempotencyKey, aggregate: domainEvent.aggregate })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        inArray(domainEvent.aggregate, appAggregates),
        sql`${domainEvent.idempotencyKey} ~ '^application:[0-9a-f-]{36}:package:[0-9a-f-]{36}:package_ready$'`,
      ),
    );
  // The key's application must be the event's own, so a subject names only that application's
  // packages.
  const subjects = keys
    .filter((k) => `application:${k.key.split(":")[1]}` === k.aggregate)
    .map((k) => `application_package:${k.key.split(":")[3]}`);
  // A general filler package (NS-316) is found by its own stored row, which names its application:
  // its request is never used once the application is withdrawn, so it closes the same way.
  const generic = await db
    .select({ requestId: genericApplicationPackage.requestId })
    .from(genericApplicationPackage)
    .where(
      and(
        eq(genericApplicationPackage.candidateId, candidateId),
        inArray(
          genericApplicationPackage.applicationId,
          appAggregates.map((aggregate) => aggregate.slice("application:".length)),
        ),
      ),
    );
  const genericIds = generic.map((g) => g.requestId);
  if (subjects.length === 0 && genericIds.length === 0) return [];
  const named = [
    ...(subjects.length > 0 ? [inArray(approvalRequest.subject, subjects)] : []),
    ...(genericIds.length > 0 ? [inArray(approvalRequest.id, genericIds)] : []),
  ];
  const open = await db
    .select({ id: approvalRequest.id })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "application_package"),
        or(...named),
        notExists(
          db
            .select({ one: approvalWithdrawal.id })
            .from(approvalWithdrawal)
            .where(eq(approvalWithdrawal.requestId, approvalRequest.id)),
        ),
        // Not closed by a live rejection.
        notExists(
          db
            .select({ one: approvalDecision.id })
            .from(approvalDecision)
            .where(
              and(
                eq(approvalDecision.requestId, approvalRequest.id),
                eq(approvalDecision.decision, "rejected"),
                notExists(
                  db
                    .select({ one: approvalUndo.id })
                    .from(approvalUndo)
                    .where(eq(approvalUndo.decisionId, approvalDecision.id)),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(approvalRequest.id));
  return open.map((r) => r.id);
}

// Whether the application's job is closed (its two newest answers both closed). The Apply
// Gateway asks this right before it claims (NS-218). An unknown application is not closed: the
// claim refuses it on its own.
export async function isPostingClosed(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ jobId: application.jobId })
    .from(application)
    .where(and(eq(application.candidateId, candidateId), eq(application.id, applicationId)));
  if (!row) return false;
  return isJobPostingClosed(db, candidateId, row.jobId, { checksOnly: true });
}
