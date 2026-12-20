import { randomUUID } from "node:crypto";
import { type CandidateId, err, ok, type Result } from "@northstar/domain";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { notRemovedFromSaved } from "./job-added-write.js";
import { linkedInSources, postingUrl } from "./job-posting-link.js";
import { type CheckSource, readCheckSources } from "./liveness-write.js";
import {
  type ATS_KINDS,
  alertLead,
  company,
  domainEvent,
  type JobProvider,
  job,
  jobSource,
  postingCheck,
} from "./schema.js";

// The job write path (NS-114, SRC-001/006/009). packages/sources decides what a posting says and
// which job it duplicates; this module only stores it, in one transaction per posting.

export type Ats = (typeof ATS_KINDS)[number];
// `provider` (NS-515): a posting a paid job-data provider returned, never read from the page.
export type SourceMethod = "ats_api" | "jsonld" | "model" | "text" | "provider";

// A posting's normalized fields. null means "not found", never a guess.
export type JobFields = {
  title: string | null;
  company: string | null;
  location: string | null;
  remote: "onsite" | "hybrid" | "remote" | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: "year" | "month" | "hour" | null;
  seniority: string | null;
  requirements: string[];
  niceToHaves: string[];
  applyUrl: string | null;
  ats: Ats | null;
  description: string | null;
  backlog?: boolean;
  postedAt: Date | null;
};

export type JobSourceInput = {
  // Canonical: tracking parameters already removed by packages/sources.
  url: string;
  method: SourceMethod;
  ats: Ats | null;
  atsPostingId: string | null;
  // Both or neither, and only with method `provider` (a CHECK, NS-515): which provider returned
  // the posting and its own id there, so a takedown notice can find it.
  provider?: JobProvider | null;
  providerPostingId?: string | null;
};

export type SaveResult = { status: "created" | "merged" | "unchanged"; jobId: string };

// The fields SRC-001 lists, counted for the event (currency and period are part of the salary).
const COUNTED: (keyof JobFields)[] = [
  "title",
  "company",
  "location",
  "remote",
  "salaryMin",
  "salaryMax",
  "seniority",
  "requirements",
  "niceToHaves",
  "applyUrl",
  "ats",
  "description",
  "postedAt",
];
const found = (f: JobFields) =>
  COUNTED.filter((k) => {
    const v = f[k];
    return Array.isArray(v) ? v.length > 0 : v !== null;
  }).length;

// Title and company decide whether a job is ready; without them it's a draft Paul completes.
export const missingOf = (f: { title: string | null; company: string | null }) =>
  [f.title ? null : "title", f.company ? null : "company"].filter((x): x is string => x !== null);

type SourceKey = Pick<JobSourceInput, "url" | "ats" | "atsPostingId"> &
  Partial<Pick<JobSourceInput, "provider" | "providerPostingId">>;

function sameSource(source: SourceKey) {
  return or(
    eq(jobSource.url, source.url),
    source.atsPostingId && source.ats
      ? and(eq(jobSource.ats, source.ats), eq(jobSource.atsPostingId, source.atsPostingId))
      : sql`false`,
    // The same provider posting read again is the same source (NS-515), whatever its URL now.
    source.provider && source.providerPostingId
      ? and(
          eq(jobSource.provider, source.provider),
          eq(jobSource.providerPostingId, source.providerPostingId),
        )
      : sql`false`,
  );
}

// Indexed lookups only. An old LinkedIn alert can already have a complete
// employer posting from a board poll. Return conflicts instead of guessing.
export function employerSourceJobs(
  db: Db,
  owner: CandidateId,
  source: Pick<JobSourceInput, "url" | "ats" | "atsPostingId">,
) {
  // One row per job (NS-528): a provider's source may share the URL with an employer source on
  // the same job, and two rows would read as a conflict. The employer's row comes first.
  return db
    .selectDistinctOn([jobSource.jobId], {
      jobId: jobSource.jobId,
      sourceUrl: jobSource.url,
      removed: sql<boolean>`not (${notRemovedFromSaved})`,
    })
    .from(jobSource)
    .innerJoin(job, and(eq(job.id, jobSource.jobId), eq(job.candidateId, owner)))
    .where(and(eq(jobSource.candidateId, owner), sameSource(source)))
    .orderBy(jobSource.jobId, sql`${jobSource.method} = 'provider'`)
    .limit(2);
}

// Whether a stored job names the same role as these fields: equal title and company, compared
// case- and spacing-insensitively. Plain code; a missing title or company is never the same role.
async function sameRole(
  tx: Pick<Db, "select">,
  candidateId: CandidateId,
  jobId: string,
  fields: Pick<JobFields, "title" | "company">,
): Promise<boolean> {
  const [stored] = await tx
    .select({ title: job.title, company: company.name })
    .from(job)
    .leftJoin(company, and(eq(company.id, job.companyId), eq(company.candidateId, candidateId)))
    .where(and(eq(job.id, jobId), eq(job.candidateId, candidateId)));
  const norm = (v: string | null | undefined) => v?.trim().replace(/\s+/g, " ").toLowerCase() ?? "";
  const [title, name] = [norm(fields.title), norm(fields.company)];
  return (
    title !== "" && name !== "" && norm(stored?.title) === title && norm(stored?.company) === name
  );
}

// Stores one posting. A source already stored (same URL, or the same ATS posting) changes nothing,
// except that an employer source may join a job only a provider's source holds (NS-528).
// `mergeInto` names an existing job this posting duplicates (SRC-006): the source joins that job
// and its fields are left as they are. Otherwise a new job is created, ready or a draft.
export async function saveIngestedJob(
  db: Db,
  input: {
    candidateId: CandidateId;
    fields: JobFields;
    source: JobSourceInput;
    mergeInto: string | null;
    firstSeenAt?: Date;
    // The model call that read the posting (ids, versions and numbers only, OBV-003), or null
    // when plain code read it.
    call?: Record<string, string | number | boolean | null> | null;
  },
): Promise<SaveResult> {
  const { candidateId, fields, source } = input;
  return db.transaction(async (tx) => {
    const matches = await tx
      .select({ jobId: jobSource.jobId, method: jobSource.method })
      .from(jobSource)
      .where(and(eq(jobSource.candidateId, candidateId), sameSource(source)))
      // Oldest first, so the answer is stable; an employer save matches at most one provider
      // row (provider sources carry no ATS id, and their URLs are unique per kind).
      .orderBy(asc(jobSource.fetchedAt), asc(jobSource.id));
    // A provider's posting already stored any way, or an employer source already stored, changes
    // nothing. An employer source whose only match is a provider's (NS-528: the provider gave the
    // job first, under the posting's own URL) joins that job, so the job is found on its board too,
    // but only when the board names the same role (title and company): the provider's data is
    // untrusted, and a job wrongly joined would pass as found on the employer's board.
    const employerMatch = matches.find((m) => m.method !== "provider");
    const [first] = matches;
    if (first && (source.method === "provider" || employerMatch)) {
      return { status: "unchanged", jobId: (employerMatch ?? first).jobId } as const;
    }
    // The caller's own duplicate pick (`mergeInto`) wins: a URL alone never chooses the job.
    const joinJob =
      input.mergeInto ??
      (first && (await sameRole(tx, candidateId, first.jobId, fields)) ? first.jobId : null);

    if (joinJob) {
      await tx.insert(jobSource).values({ candidateId, jobId: joinJob, ...source });
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(jobSource)
        .where(eq(jobSource.jobId, joinJob));
      await insertEvent(tx, candidateId, joinJob, "job.merged", "Same role seen again", {
        method: source.method,
        sources: n,
      });
      return { status: "merged", jobId: joinJob } as const;
    }

    const companyId = fields.company ? await companyIdFor(tx, candidateId, fields.company) : null;
    const missing = missingOf(fields);
    const { company: _company, ...columns } = fields;
    const [row] = await tx
      .insert(job)
      .values({
        candidateId,
        companyId,
        url: source.url,
        firstSeenAt: input.firstSeenAt,
        status: missing.length === 0 ? "ready" : "draft",
        missingFields: missing,
        ...columns,
      })
      .returning({ id: job.id });
    if (!row) throw new Error("job insert returned no row");
    await tx.insert(jobSource).values({ candidateId, jobId: row.id, ...source });
    await insertEvent(tx, candidateId, row.id, "job.ingested", "Job added from a link", {
      method: source.method,
      ats: source.ats,
      fieldsFound: found(fields),
      draft: missing.length > 0,
      ...(input.call ? { call: input.call } : {}),
    });
    return { status: "created", jobId: row.id } as const;
  });
}

// Scoped posting text can finish a previous capture (including a draft
// already tried by the model). Only fill gaps, keeping the job and its history.
export async function completePosting(
  db: Db,
  owner: CandidateId,
  jobId: string,
  fields: JobFields,
) {
  const where = and(eq(job.candidateId, owner), eq(job.id, jobId));
  const [current] = await db
    .select({
      status: job.status,
      title: job.title,
      companyId: job.companyId,
      description: job.description,
      location: job.location,
      remote: job.remote,
      applyUrl: job.applyUrl,
      ats: job.ats,
    })
    .from(job)
    .where(where)
    .for("update");
  if (!current || !fields.company || !fields.title || !fields.description) return;
  if (current.status === "ready" && current.description) return;
  await db
    .update(job)
    .set({
      status: "ready",
      missingFields: [],
      title: current.title || fields.title,
      companyId: current.companyId ?? (await companyIdFor(db, owner, fields.company)),
      description: current.description || fields.description,
      location: current.location ?? fields.location,
      remote: current.remote ?? fields.remote,
      applyUrl: current.applyUrl ?? fields.applyUrl,
      ats: current.ats ?? fields.ats,
    })
    .where(where);
  if (current.status === "draft")
    await insertEvent(db, owner, jobId, "job.draft_completed", "Draft completed from posting", {
      method: "text",
    });
}

// The company with this name (case and surrounding space ignored), created if new.
export async function companyIdFor(
  tx: Pick<Db, "select" | "insert">,
  candidateId: CandidateId,
  name: string,
): Promise<string> {
  const clean = name.trim();
  const [hit] = await tx
    .select({ id: company.id })
    .from(company)
    .where(
      and(
        eq(company.candidateId, candidateId),
        sql`lower(trim(${company.name})) = lower(${clean})`,
      ),
    )
    .limit(1);
  if (hit) return hit.id;
  const [created] = await tx.insert(company).values({ candidateId, name: clean }).returning();
  if (!created) throw new Error("company insert returned no row");
  return created.id;
}

// The fields Paul may set by hand on a job (a draft's gaps, or a wrong value).
const EDITABLE = {
  title: "text",
  company: "text",
  location: "text",
  remote: "remote",
  salaryMin: "int",
  salaryMax: "int",
  seniority: "text",
  applyUrl: "url",
} as const;
type Editable = keyof typeof EDITABLE;

export type SetFieldError =
  | { kind: "NotEditable"; field: string }
  | { kind: "BadValue"; field: string }
  | { kind: "NotFound" };

// Paul's edit of one field. Completing a draft's last missing field makes the job ready.
export async function setJobField(
  db: Db,
  input: { candidateId: CandidateId; jobId: string; field: string; value: string },
): Promise<Result<{ status: "draft" | "ready"; missingFields: string[] }, SetFieldError>> {
  if (!(input.field in EDITABLE)) return err({ kind: "NotEditable", field: input.field });
  const field = input.field as Editable;
  const value = input.value.trim();
  const kind = EDITABLE[field];
  const bad = () => err({ kind: "BadValue", field } as const);
  if (value === "") return bad();
  let parsed: string | number = value;
  if (kind === "int") {
    if (!/^\d{1,9}$/.test(value)) return bad();
    parsed = Number(value);
  }
  if (kind === "remote" && !["onsite", "hybrid", "remote"].includes(value)) return bad();
  if (kind === "url" && !/^https?:\/\/\S+$/.test(value)) return bad();

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        status: job.status,
        title: job.title,
        companyId: job.companyId,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
      })
      .from(job)
      .where(and(eq(job.id, input.jobId), eq(job.candidateId, input.candidateId)));
    if (!current) return err({ kind: "NotFound" } as const);
    // The database refuses min > max; say so plainly instead of failing on its check.
    const min = field === "salaryMin" ? (parsed as number) : current.salaryMin;
    const max = field === "salaryMax" ? (parsed as number) : current.salaryMax;
    if (min !== null && max !== null && min > max) return bad();
    const set: Partial<typeof job.$inferInsert> =
      field === "company"
        ? { companyId: await companyIdFor(tx, input.candidateId, value) }
        : { [field]: parsed };
    const title = field === "title" ? value : current.title;
    const hasCompany = field === "company" || current.companyId !== null;
    const missing = missingOf({ title, company: hasCompany ? "set" : null });
    const status = missing.length === 0 ? "ready" : "draft";
    await tx
      .update(job)
      .set({ ...set, status, missingFields: missing })
      .where(eq(job.id, input.jobId));
    if (current.status === "draft" && status === "ready") {
      await insertEvent(
        tx,
        input.candidateId,
        input.jobId,
        "job.draft_completed",
        "Draft completed by Paul",
        {
          field,
        },
      );
    }
    return ok({ status, missingFields: missing } as const);
  });
}

// "Fill it in" on a draft in the app (NS-338 slice 3): Paul's title and company for a job saved
// as a draft, through setJobField, the `jobs set` write path. Only a draft: a ready job's fields
// stay with `jobs set`. One transaction holding the job's row lock, so a save that makes it ready
// meanwhile can't be overwritten, and a refused title leaves the company unwritten too. Company
// first, so the title completes it and `job.draft_completed` is written once.
export type FillDraftError = { kind: "NotFound" } | { kind: "NotDraft" } | SetFieldError;

// Carries a refused field out of the transaction, so the company written before it rolls back.
class FillRefused extends Error {
  constructor(readonly refusal: SetFieldError) {
    super("FillRefused");
  }
}

export async function fillDraftJob(
  db: Db,
  input: { candidateId: CandidateId; jobId: string; title: string; company: string },
): Promise<Result<{ status: "draft" | "ready" }, FillDraftError>> {
  try {
    return await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ status: job.status })
        .from(job)
        .where(and(eq(job.id, input.jobId), eq(job.candidateId, input.candidateId)))
        .for("update");
      if (!current) return err({ kind: "NotFound" } as const);
      if (current.status !== "draft") return err({ kind: "NotDraft" } as const);
      // setJobField's own transaction runs as a savepoint inside this one.
      const scoped = tx as unknown as Db;
      const base = { candidateId: input.candidateId, jobId: input.jobId };
      const company = await setJobField(scoped, {
        ...base,
        field: "company",
        value: input.company,
      });
      if (!company.ok) throw new FillRefused(company.error);
      const title = await setJobField(scoped, { ...base, field: "title", value: input.title });
      if (!title.ok) throw new FillRefused(title.error);
      return ok({ status: title.value.status });
    });
  } catch (error) {
    if (error instanceof FillRefused) return err(error.refusal);
    throw error;
  }
}

export type DedupeCandidate = {
  jobId: string;
  company: string | null;
  title: string | null;
  location: string | null;
  description: string | null;
  sources: { url: string; ats: Ats | null; atsPostingId: string | null }[];
};

// How far back the content rule looks (NS-426): only jobs first seen this recently carry their
// description, so a poll never reads every description ever stored. ATS ids and links still match
// every job. A posting first seen longer ago is likely filled, and the queue ignores it past 30 days.
export const CONTENT_DEDUPE_DAYS = 90;

// Every job with what dedupe compares (SRC-006). Two queries whatever the table's size: the jobs,
// then the candidate's sources by `job_source.candidate_id`, grouped with a Map. Never an
// `inArray` over every job id, which Postgres refuses past 65,535 parameters (NS-426).
export async function readDedupeCandidates(
  db: Db,
  candidateId: CandidateId,
  now: Date = new Date(),
): Promise<DedupeCandidate[]> {
  const since = new Date(now.getTime() - CONTENT_DEDUPE_DAYS * 86_400_000);
  const rows = await db
    .select({
      jobId: job.id,
      company: company.name,
      title: job.title,
      location: job.location,
      // Older jobs' descriptions stay in the database: the content rule needs one, so it skips them.
      description: sql<
        string | null
      >`case when ${job.firstSeenAt} >= ${since.toISOString()}::timestamptz then ${job.description} end`,
    })
    .from(job)
    .leftJoin(company, eq(company.id, job.companyId))
    .where(eq(job.candidateId, candidateId))
    .orderBy(job.firstSeenAt);
  const sources = await db
    .select({
      jobId: jobSource.jobId,
      url: jobSource.url,
      ats: jobSource.ats,
      atsPostingId: jobSource.atsPostingId,
    })
    .from(jobSource)
    .where(eq(jobSource.candidateId, candidateId))
    .orderBy(jobSource.fetchedAt);
  const byJob = new Map<string, DedupeCandidate["sources"]>();
  for (const { jobId, url, ats, atsPostingId } of sources) {
    const list = byJob.get(jobId) ?? [];
    list.push({ url, ats: ats as Ats | null, atsPostingId });
    byJob.set(jobId, list);
  }
  return rows.map((r) => ({ ...r, sources: byJob.get(r.jobId) ?? [] }));
}

export type JobListItem = {
  id: string;
  status: "draft" | "ready";
  title: string | null;
  company: string | null;
  location: string | null;
  postedAt: Date | null;
  backlog?: boolean;
  firstSeenAt: Date;
  // Display link. A merged employer posting can supersede the original LinkedIn link.
  url: string;
  linkedin?: true;
  // The source the liveness pass would check (readCheckSources), or null when it never checks this
  // job (NS-592). Never shown; `url` is the link Paul opens.
  checkSource: CheckSource | null;
  sources: number;
  missingFields: string[];
  // The latest fit score (NS-116), or null before the job is scored.
  fit: {
    score: number;
    band: "queue" | "suggest" | "skip";
    reason: string;
    stretch: boolean;
  } | null;
};

// Jobs newest first (SRC-009): by posting time when the source gave one, else first seen.
export async function listJobs(db: Db, candidateId: CandidateId): Promise<JobListItem[]> {
  const rows = await db
    .select({
      id: job.id,
      status: job.status,
      title: job.title,
      company: company.name,
      location: job.location,
      backlog: job.backlog,
      postedAt: job.postedAt,
      firstSeenAt: job.firstSeenAt,
      url: job.url,
      linkedInSources,
      // Captures can precede email or outlive the 30-day alert window. Use
      // owner-scoped job IDs, never tracking parameters on a company URL.
      linkedin: sql<boolean | null>`${job.id} in (
        select ${postingCheck.jobId} from ${postingCheck} where ${postingCheck.candidateId} = ${candidateId}
        union all
        select ${alertLead.jobId} from ${alertLead} where ${alertLead.candidateId} = ${candidateId}
      )`,
      missingFields: job.missingFields,
      sources: sql<number>`(select count(*)::int from ${jobSource} where ${jobSource.jobId} = ${job.id})`,
      fit: sql<
        JobListItem["fit"]
      >`(select json_build_object('score', ${fitScore.score}, 'band', ${fitScore.band}, 'reason', ${fitScore.reason}, 'stretch', ${fitScore.stretch}) from ${fitScore} where ${fitScore.jobId} = ${job.id} order by ${fitScore.scoredAt} desc limit 1)`,
    })
    .from(job)
    .leftJoin(company, eq(company.id, job.companyId))
    .where(eq(job.candidateId, candidateId))
    .orderBy(desc(sql`coalesce(${job.postedAt}, ${job.firstSeenAt})`));
  const checked = await readCheckSources(db, candidateId);
  return rows.map(({ linkedInSources: links, linkedin, ...r }) => ({
    ...r,
    ...(linkedin || links !== null ? { linkedin: true as const } : {}),
    checkSource: checked.get(r.id) ?? null,
    url: postingUrl(r.url, links),
    status: r.status as "draft" | "ready",
  }));
}

async function insertEvent(
  tx: Pick<Db, "insert">,
  candidateId: CandidateId,
  jobId: string,
  type: "job.ingested" | "job.merged" | "job.draft_completed",
  reason: string,
  // Counts, methods, field names and the call record only: never a title, company, URL or text.
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId,
    aggregate: `job:${jobId}`,
    type,
    actor: "user",
    reason,
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    idempotencyKey: `${type}:${jobId}:${randomUUID()}`,
    occurredAt: new Date(),
  });
}
