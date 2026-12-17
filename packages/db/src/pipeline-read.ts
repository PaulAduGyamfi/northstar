import {
  APPLICATION_STATUSES,
  type ApplicationHistory,
  type ApplicationStatus,
  ashbyPageOf,
  byHandUrlOf,
  type CandidateId,
  copilotFillAt,
  copilotUrlOf,
  feedLine,
  handApplyUrlOf,
  hostedApplyUrlOf,
  isSubmittedVia,
  REWORDED_RESUME_KEY,
  type ResumeVariant,
  type SubmittedVia,
} from "@northstar/domain";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  max,
  min,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { latestFit } from "./application-fit.js";
import { applySubmission } from "./apply-schema.js";
import type { Db } from "./db.js";
import { feedShown } from "./feed-read.js";
import type { FitBand } from "./fit-write.js";
import { inSpan } from "./resilience-event.js";
import { application, company, domainEvent, job, jobSource } from "./schema.js";

// The pipeline board and application timeline (NS-168, DSH-001, DSH-006). Read-only. Timeline
// text comes only from feedLine (db.md), never raw payloads.

export type ApplicationRow = {
  applicationId: string;
  // The job it is for (the job queue: its own page at /jobs/<id>).
  jobId: string;
  status: ApplicationStatus;
  // Null while the job is a draft without them (NS-114).
  jobTitle: string | null;
  company: string | null;
  ats: string | null;
  // The job's latest fit score and band (NS-207), or null while it is unscored.
  fitScore: number | null;
  fitBand: FitBand | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt?: Date | null;
  pickedUpAt?: Date | null;
};

// What the pipeline can be narrowed by (NS-207, DSH-001), applied in SQL. All optional; the API
// checks their shapes first.
export type ApplicationFilter = {
  // Part of the company name, case-insensitive.
  company?: string;
  band?: FitBand;
  // The job's ATS, or "other" for a job with none.
  source?: string;
  // The application's creation day, inclusive, YYYY-MM-DD in UTC.
  from?: string;
  to?: string;
};

export type TimelineItem = { occurredAt: Date; type: string; actor: string; line: string };

// The board shows at most this many: far above a year of applying.
export const MAX_APPLICATIONS = 500;
// One application's timeline holds at most this many events.
const MAX_TIMELINE = 500;

const columns = {
  applicationId: application.id,
  jobId: job.id,
  status: application.status,
  jobTitle: job.title,
  company: company.name,
  ats: job.ats,
  fitScore: sql<number | null>`${latestFit("score")}`,
  fitBand: sql<string | null>`${latestFit("band")}`,
  createdAt: application.createdAt,
  updatedAt: application.updatedAt,
};

// Read the original submission once per application, including ones entered by hand.
function submissionTimes(db: Db, candidateId: CandidateId) {
  return db
    .select({
      aggregate: domainEvent.aggregate,
      submittedAt: min(domainEvent.occurredAt).as("submitted_at"),
    })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        inArray(domainEvent.type, ["application.submitted", "application.created"]),
        sql`${domainEvent.payload}->>'to' = 'submitted'`,
      ),
    )
    .groupBy(domainEvent.aggregate)
    .as("submissions");
}

// Group once for the whole list. A resolved account step can have an earlier claim,
// so keep the latest and never carry it into a new preparation or approval round.
function latestClaims(db: Db, candidateId: CandidateId) {
  return db
    .select({
      appId: applySubmission.applicationId,
      pickedUpAt: max(applySubmission.startedAt).as("picked_up_at"),
    })
    .from(applySubmission)
    .where(eq(applySubmission.candidateId, candidateId))
    .groupBy(applySubmission.applicationId)
    .as("claims");
}

function afterPickup(claims: ReturnType<typeof latestClaims>) {
  return and(
    eq(claims.appId, application.id),
    inArray(application.status, [
      "submitting",
      "needs_human",
      "submitted",
      "confirmed",
      "in_process",
      "offer",
      "rejected",
      "ghosted",
    ]),
  );
}

const toRow = (
  r: Omit<ApplicationRow, "status" | "fitBand"> & { status: string; fitBand: string | null },
): ApplicationRow => ({
  ...r,
  status: r.status as ApplicationStatus,
  fitBand: r.fitBand as FitBand | null,
});

const DAY_MS = 24 * 60 * 60 * 1000;

// The filter's conditions; each is a bound parameter, never text spliced into SQL.
function filterConditions(f: ApplicationFilter): SQL[] {
  const out: SQL[] = [];
  if (f.company !== undefined) {
    out.push(sql`strpos(lower(${company.name}), lower(${f.company})) > 0`);
  }
  if (f.band !== undefined) out.push(sql`${latestFit("band")} = ${f.band}`);
  if (f.source === "other") out.push(isNull(job.ats));
  else if (f.source !== undefined) out.push(eq(job.ats, f.source));
  if (f.from !== undefined) out.push(gte(application.createdAt, new Date(`${f.from}T00:00:00Z`)));
  if (f.to !== undefined) {
    out.push(lt(application.createdAt, new Date(Date.parse(`${f.to}T00:00:00Z`) + DAY_MS)));
  }
  return out;
}

export async function listApplications(
  db: Db,
  candidateId: CandidateId,
  filter: ApplicationFilter = {},
): Promise<ApplicationRow[]> {
  const conditions = filterConditions(filter);
  return inSpan(
    "db.pipeline.list",
    { "northstar.pipeline.filters": conditions.length },
    async (span) => {
      const claims = latestClaims(db, candidateId);
      const submissions = submissionTimes(db, candidateId);
      const rows = await db
        .select({ ...columns, submittedAt: submissions.submittedAt, pickedUpAt: claims.pickedUpAt })
        .from(application)
        .innerJoin(job, eq(job.id, application.jobId))
        .leftJoin(company, eq(company.id, job.companyId))
        .leftJoin(claims, afterPickup(claims))
        .leftJoin(submissions, eq(submissions.aggregate, sql`'application:' || ${application.id}`))
        .where(and(eq(application.candidateId, candidateId), ...conditions))
        .orderBy(desc(application.updatedAt), asc(application.id))
        .limit(MAX_APPLICATIONS);
      span.setAttribute("northstar.pipeline.applications", rows.length);
      return rows.map(toRow);
    },
  );
}

// One application and its events, oldest first, or null when it isn't this candidate's.
export async function readApplicationTimeline(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{
  application: ApplicationRow;
  items: TimelineItem[];
  postingUrl: string;
  // NS-393: the posting on a site Paul applies to himself (`byHandUrlOf` over the job's sources,
  // oldest first as the package step reads them), or since NS-477 its Copilot page, else null
  // (`handApplyUrlOf`). The job's own URL may be a feed's. `copilot`: the page is a Copilot one,
  // where the extension fills the form and Paul presses Submit (never one it may not fill at all,
  // `copilotFillAt`, NS-488).
  byHandUrl: string | null;
  copilot: boolean;
  // NS-488: a page Paul applies on himself that the extension may not fill at all
  // (SmartRecruiters' shared host, `copilotFillAt` null), so no fill is offered for it.
  noFill: boolean;
} | null> {
  return inSpan("db.pipeline.timeline", {}, async (span) => {
    const claims = latestClaims(db, candidateId);
    const submissions = submissionTimes(db, candidateId);
    const [row] = await db
      .select({
        ...columns,
        submittedAt: submissions.submittedAt,
        pickedUpAt: claims.pickedUpAt,
        postingUrl: job.url,
      })
      .from(application)
      .innerJoin(job, eq(job.id, application.jobId))
      .leftJoin(company, eq(company.id, job.companyId))
      .leftJoin(claims, afterPickup(claims))
      .leftJoin(submissions, eq(submissions.aggregate, sql`'application:' || ${application.id}`))
      .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
    if (!row) return null;
    const events = await db
      .select({
        occurredAt: domainEvent.occurredAt,
        type: domainEvent.type,
        actor: domainEvent.actor,
        reason: domainEvent.reason,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          or(
            // Its own status moves (transitionApplication).
            eq(domainEvent.aggregate, `application:${applicationId}`),
            // Events about it from other aggregates: submissions, handoffs, mail links.
            sql`${domainEvent.payload}->>'applicationId' = ${applicationId}`,
          ),
          // One line per stop (NS-432): the handoff's opening repeats it.
          feedShown(),
        ),
      )
      // The newest MAX_TIMELINE, so a long history drops its oldest events, never its latest.
      .orderBy(desc(domainEvent.position))
      .limit(MAX_TIMELINE);
    span.setAttribute("northstar.pipeline.events", events.length);
    const jobId = row.jobId;
    const sources = await db
      .select({ ats: jobSource.ats, url: jobSource.url, postingId: jobSource.atsPostingId })
      .from(jobSource)
      .where(and(eq(jobSource.candidateId, candidateId), eq(jobSource.jobId, jobId)))
      .orderBy(jobSource.fetchedAt, jobSource.id);
    const { postingUrl, ...applicationRow } = row;
    const byHandSiteUrl = byHandUrlOf(sources);
    const copilotPage = byHandSiteUrl === null ? copilotUrlOf(sources) : null;
    const fillable = copilotPage !== null && copilotFillAt(copilotPage) !== null;
    return {
      application: toRow(applicationRow),
      postingUrl: ashbyPageOf(sources) ?? hostedApplyUrlOf(sources) ?? postingUrl,
      byHandUrl: handApplyUrlOf(sources),
      copilot: fillable,
      noFill: copilotPage !== null && !fillable,
      // Shown oldest first.
      items: events.reverse().map((e) => ({
        occurredAt: e.occurredAt,
        type: e.type,
        actor: e.actor,
        line: feedLine({ type: e.type, actor: e.actor, reason: e.reason, payload: e.payload }),
      })),
    };
  });
}

// The metrics read at most this many applications: years of applying. Past it the newest are kept
// (NS-414): "Your results" counts this week, which must never be the part cut.
const MAX_HISTORIES = 5000;
const STATUS_SET: ReadonlySet<string> = new Set(APPLICATION_STATUSES);

// Each application's history for the pipeline metrics (NS-208, DSH-002/004): when it was created,
// its job's ATS, the fit band it had when Paul applied (NS-425) and posting time (null when
// unknown), and its status moves from the
// `application.*` events, oldest first. Ids, times, statuses and bands only: never a title,
// company or text.
export async function readApplicationHistories(
  db: Db,
  candidateId: CandidateId,
): Promise<ApplicationHistory[]> {
  return inSpan("db.pipeline.histories", {}, async (span) => {
    const apps = await db
      .select({
        id: application.id,
        createdAt: application.createdAt,
        source: job.ats,
        jobId: job.id,
        // The posting time only: when Northstar first saw a job is near when Paul applied, and
        // would make every undated job look applied-within-a-day. Unknown stays unknown.
        postedAt: job.postedAt,
      })
      .from(application)
      .innerJoin(job, eq(job.id, application.jobId))
      .where(eq(application.candidateId, candidateId))
      .orderBy(desc(application.createdAt), desc(application.id))
      .limit(MAX_HISTORIES)
      // Oldest first again, as callers read them.
      .then((rows) => rows.reverse());
    const moves = await db
      .select({
        aggregate: domainEvent.aggregate,
        to: sql<string | null>`${domainEvent.payload}->>'to'`,
        via: sql<string | null>`${domainEvent.payload}->>'submittedVia'`,
        at: domainEvent.occurredAt,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          sql`${domainEvent.aggregate} like 'application:%'`,
          sql`${domainEvent.type} like 'application.%'`,
        ),
      )
      .orderBy(asc(domainEvent.position));
    const byApp = new Map<string, { to: ApplicationStatus; at: Date }[]>();
    // How each went out (NS-414): the newest `submittedVia` its events carry, as readOrigins folds it.
    const viaOf = new Map<string, SubmittedVia>();
    for (const m of moves) {
      if (isSubmittedVia(m.via)) viaOf.set(m.aggregate.slice("application:".length), m.via);
      // Status moves and `application.created` (its entry status, or `submitted` for one Paul
      // sent by hand) carry a `to`; any other application event is skipped.
      if (m.to === null || !STATUS_SET.has(m.to)) continue;
      const id = m.aggregate.slice("application:".length);
      const list = byApp.get(id) ?? [];
      list.push({ to: m.to as ApplicationStatus, at: m.at });
      byApp.set(id, list);
    }
    const variants = await readResumeVariants(db, candidateId);
    const scores = await readJobBands(db, candidateId);
    span.setAttribute("northstar.pipeline.applications", apps.length);
    return apps.map((a) => ({
      createdAt: a.createdAt,
      source: a.source,
      fitBand: bandAtApplying(scores.get(a.jobId) ?? [], byApp.get(a.id) ?? []),
      postedAt: a.postedAt,
      moves: byApp.get(a.id) ?? [],
      submittedVia: viaOf.get(a.id) ?? null,
      variant: variants.get(a.id) ?? null,
    }));
  });
}

// Each job's band changes, oldest first: when its band became what it is, for jobs Paul has an
// application for. Only a score whose band differs from the one before it is kept: bandAtApplying
// gives the same answer from these, and a job rescored many times stays a few rows. Bands and times
// only.
async function readJobBands(
  db: Db,
  candidateId: CandidateId,
): Promise<Map<string, { band: FitBand; at: Date }[]>> {
  const result = (await db.execute(sql`
    select job_id as "jobId", band, scored_at as "at"
    from (
      select f.job_id, f.band, f.scored_at, f.id,
        lag(f.band) over (partition by f.job_id order by f.scored_at, f.id) as previous
      from fit_score f
      where f.candidate_id = ${candidateId}
        and exists (
          select 1 from application a
          where a.job_id = f.job_id and a.candidate_id = ${candidateId}
        )
    ) s
    where previous is null or previous <> band
    -- Newest first, so a cut drops the oldest changes; reversed below to oldest first.
    order by scored_at desc, id desc
    limit ${MAX_BAND_ROWS}
  `)) as unknown as { rows: { jobId: string; band: string; at: Date | string }[] };
  const out = new Map<string, { band: FitBand; at: Date }[]>();
  for (const r of [...result.rows].reverse()) {
    const list = out.get(r.jobId) ?? [];
    list.push({ band: r.band as FitBand, at: new Date(r.at) });
    out.set(r.jobId, list);
  }
  return out;
}

// A ceiling on band changes read at once, far above what MAX_HISTORIES applications make.
const MAX_BAND_ROWS = 50_000;

// The band the job had when Paul applied (NS-425): its newest score at or before the first move
// to `submitted`, else its first score after it (one sent before any score), else none. Not
// applied yet: its newest band, as before.
function bandAtApplying(
  scores: readonly { band: FitBand; at: Date }[],
  moves: readonly { to: ApplicationStatus; at: Date }[],
): ApplicationHistory["fitBand"] {
  const applied = moves.find((m) => m.to === "submitted")?.at;
  if (applied === undefined) return (scores.at(-1)?.band ?? null) as ApplicationHistory["fitBand"];
  const before = scores.filter((s) => s.at.getTime() <= applied.getTime()).at(-1);
  return ((before ?? scores[0])?.band ?? null) as ApplicationHistory["fitBand"];
}

// Which resume each application's newest stored package sends (NS-414), of either kind:
// `edited` when Paul's edit filed that package (an `approval_edit` names its request),
// `reworded` when its resume PDF is a tailored version of the application's own job that Claude
// reworded (`rewordedFrom`, as resumeIsReworded reads it), else `tailored`. Ids and codes only.
// The newest package is the one sent: results() reads a variant
// only for a submitted application, and nothing files a package for one once it went out (a new
// round needs a rejection first, before any submit). Keep that true, or read the package behind
// the submission's approved decision instead.
async function readResumeVariants(
  db: Db,
  candidateId: CandidateId,
): Promise<Map<string, ResumeVariant>> {
  const result = (await db.execute(sql`
    select distinct on (p.application_id)
      p.application_id as "applicationId",
      -- An edit counts only when some edit in the package's chain changed more than a career
      -- site package's later-page values: Paul ticking saved answers (NS-162 slice 3) adds his own
      -- stored values and edits no answer (NS-425).
      exists (
        with recursive chain(request_id, previous_request_id, depth) as (
          select e.request_id, e.previous_request_id, 1 from approval_edit e
          where e.request_id = p.request_id and e.candidate_id = p.candidate_id
          union all
          select e.request_id, e.previous_request_id, c.depth + 1 from approval_edit e
          join chain c on e.request_id = c.previous_request_id
          -- The unique keys keep a chain a line; the cap only guards bad data.
          where e.candidate_id = p.candidate_id and c.depth < 100
        )
        select 1 from chain c
        where not exists (
          select 1
          from generic_application_package n
          join generic_application_package o
            on o.request_id = c.previous_request_id and o.candidate_id = n.candidate_id
          where n.request_id = c.request_id
            and n.candidate_id = p.candidate_id
            and (n.package - 'laterPageValues') = (o.package - 'laterPageValues')
        )
      ) as "edited",
      exists (
        select 1
        from tailored_resume t
        join application a on a.job_id = t.job_id and a.candidate_id = t.candidate_id
        where a.id = p.application_id
          and t.candidate_id = p.candidate_id
          and t.pdf_sha256 = p.package -> 'resume' ->> 'sha256'
          and jsonb_exists(t.resume, ${REWORDED_RESUME_KEY})
      ) as "reworded"
    from (
      select candidate_id, application_id, request_id, package, created_at
      from application_package
      union all
      select candidate_id, application_id, request_id, package, created_at
      from generic_application_package
    ) p
    where p.candidate_id = ${candidateId}
    order by p.application_id, p.created_at desc, p.request_id desc
  `)) as unknown as {
    rows: { applicationId: string; edited: boolean; reworded: boolean }[];
  };
  const out = new Map<string, ResumeVariant>();
  for (const r of result.rows) {
    out.set(r.applicationId, r.edited ? "edited" : r.reworded ? "reworded" : "tailored");
  }
  return out;
}

export const APPLICATION_SKIP_REASONS = ["captcha"] as const;
export type ApplicationSkipReason = (typeof APPLICATION_SKIP_REASONS)[number];

const SKIP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Why withdrawn applications were automatically skipped by Northstar (fixed code only, read from
// the newest application.withdrawn event per application). Read-only, scoped to the candidate.
export async function readApplicationSkipReasons(
  db: Db,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Map<string, ApplicationSkipReason>> {
  const ids = [...new Set(applicationIds.filter((id) => SKIP_UUID.test(id)))].slice(
    0,
    MAX_APPLICATIONS,
  );
  const out = new Map<string, ApplicationSkipReason>();
  if (ids.length === 0) return out;
  const aggregates = ids.map((id) => `application:${id}`);
  return inSpan("db.pipeline.skip_reasons", { "northstar.pipeline.apps": ids.length }, async () => {
    const rows = await db
      .selectDistinctOn([domainEvent.aggregate], {
        aggregate: domainEvent.aggregate,
        reasonCode: sql<string | null>`${domainEvent.payload}->>'reasonCode'`,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          eq(domainEvent.type, "application.withdrawn"),
          inArray(domainEvent.aggregate, aggregates),
        ),
      )
      .orderBy(domainEvent.aggregate, desc(domainEvent.position));
    for (const r of rows) {
      if (r.reasonCode === "captcha_skipped") {
        out.set(r.aggregate.slice("application:".length), "captcha");
      }
    }
    return out;
  });
}

// The visual board limits its rows. Answer pickup must still find older queued jobs.
// Read only their identities here and fetch progress in bounded groups at the caller.
export async function queuedAnswerJobs(db: Db, candidateId: CandidateId) {
  return db
    .select({ applicationId: application.id, jobTitle: job.title, company: company.name })
    .from(application)
    .innerJoin(job, eq(job.id, application.jobId))
    .leftJoin(company, eq(company.id, job.companyId))
    .where(and(eq(application.candidateId, candidateId), eq(application.status, "queued")))
    .orderBy(desc(application.updatedAt), asc(application.id));
}
