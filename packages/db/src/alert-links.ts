import { type CandidateId, employerJobUrl } from "@northstar/domain";
import { and, desc, eq, isNotNull, isNull, lt, not, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { notRemovedFromSaved } from "./job-added-write.js";
import { linkedInSources, postingUrl } from "./job-posting-link.js";
import {
  completePosting,
  employerSourceJobs,
  type JobFields,
  type JobSourceInput,
  type SaveResult,
  saveIngestedJob,
} from "./job-write.js";
import { alertSince, linkAlert, visibleListings } from "./linkedin-alerts.js";
import { readClosedJobIds } from "./liveness-write.js";
import { isUniqueViolation } from "./mail-status-write.js";
import { alertLead, company, job, jobChannel, jobSource, postingCheck } from "./schema.js";

const expiredFeed = (now: Date) => sql<boolean>`exists(select 1 from ${jobChannel}
  where ${jobChannel.candidateId} = ${job.candidateId} and ${jobChannel.jobId} = ${job.id}
  group by ${jobChannel.jobId}
  having bool_and(${jobChannel.channel} = 'feed') and max(${jobChannel.expiresAt}) <= ${now.toISOString()}::timestamptz)`;

// Older extension saves kept the LinkedIn URL as the job's identity. Recover
// only the numeric ID from a job permalink or a selected search result.
const legacyId = sql<string>`coalesce(
  substring(${job.url} from '^https://(?:www[.])?linkedin[.]com/jobs/view/(?:[a-zA-Z0-9_-]+-)?([1-9][0-9]{0,19})/?(?:[?][^#]*)?$'),
  substring(${job.url} from '^https://(?:www[.])?linkedin[.]com/jobs/search/?[?](?:[^#]*&)?currentJobId=([1-9][0-9]{0,19})(?:&[^#]*)?$'))`;

const recentJob = (now: Date) =>
  sql`coalesce(${job.postedAt}, ${job.firstSeenAt}) between ${alertSince(now).toISOString()}::timestamptz and ${now.toISOString()}::timestamptz`;

function selectedPosting(url: string, id: string) {
  const selected = URL.parse(url)?.searchParams.getAll("currentJobId");
  return selected && (!selected.length || (selected.length === 1 && selected[0] === id));
}

async function legacyPosting(
  db: Db,
  owner: CandidateId,
  now: Date,
  query: { started: Date } | { id: string },
) {
  // Keep source and liveness reads bounded even with many earlier saves.
  const batch = 32;
  for (let offset = 0; ; offset += batch) {
    const rows = await db
      .select({
        jobId: job.id,
        postingId: legacyId,
        url: job.url,
        sources: linkedInSources,
        checkedAt: postingCheck.checkedAt,
      })
      .from(job)
      .leftJoin(
        postingCheck,
        and(eq(postingCheck.candidateId, job.candidateId), eq(postingCheck.postingId, legacyId)),
      )
      .where(
        and(
          eq(job.candidateId, owner),
          recentJob(now),
          sql`(${job.url} like 'https://www.linkedin.com/jobs/%' or ${job.url} like 'https://linkedin.com/jobs/%')`,
          "id" in query
            ? eq(legacyId, query.id)
            : and(
                isNotNull(legacyId),
                or(isNull(postingCheck.checkedAt), lt(postingCheck.checkedAt, query.started)),
              ),
          isNull(postingCheck.jobId),
          notRemovedFromSaved,
          not(expiredFeed(now)),
        ),
      )
      .orderBy(sql`${postingCheck.checkedAt} asc nulls first`, desc(job.firstSeenAt), job.id)
      .limit(batch)
      .offset(offset);
    const closed = await readClosedJobIds(
      db,
      owner,
      rows.map((r) => r.jobId),
    );
    for (const row of rows) {
      if (!selectedPosting(row.url, row.postingId)) continue;
      if (!closed.has(row.jobId) && !row.sources?.some((url) => employerJobUrl(url))) return row;
    }
    if (rows.length < batch) return null;
  }
}

// A legacy save can have a visible link in postingCheck without an
// employer source. Package preparation reads jobSource, so repair those too.
const hasEmployerSource = sql<boolean>`exists (
    select 1 from ${jobSource}
    where ${jobSource.candidateId} = ${job.candidateId} and ${jobSource.jobId} = ${job.id}
    and ${jobSource.url} ~* '^https://' and ${jobSource.url} !~* '^https://([a-z0-9-]+[.])*(linkedin[.]com|lnkd[.]in)[.]?/'
)`;
const needsPosting = sql<boolean>`(${job.status} = 'draft' or coalesce(${job.description}, '') = ''
  or (${legacyId} is not null and not ${hasEmployerSource}))`;

// Old alerts stored their destination in the lead alone. Extension saves may
// instead have only a posting check or a LinkedIn job with one employer source.
// Join these identities before limiting the batch. A missing Gmail receipt,
// or a previous attempt time, must not hide a usable employer posting.
type DetailQuery = {
  id?: string;
  excluded?: readonly string[];
  started?: Date;
  includeComplete?: boolean;
};
async function storedPostings(
  db: Db,
  owner: CandidateId,
  now: Date,
  limit: number,
  query: DetailQuery,
) {
  const output: {
    postingId: string;
    url: string;
    jobId: string | null;
    title: string | null;
    company: string | null;
    checkedAt: Date | null;
    complete: boolean;
  }[] = [];
  if (limit <= 0) return output;
  const selectId = (id: SQL) => (query.id !== undefined ? eq(id, query.id) : undefined);
  const leads = db
    .select()
    .from(alertLead)
    .where(and(visibleListings(owner, now), selectId(sql`${alertLead.postingId}`)))
    .as("leads");
  const checks = db
    .select()
    .from(postingCheck)
    .where(and(eq(postingCheck.candidateId, owner), selectId(sql`${postingCheck.postingId}`)))
    .as("checks");
  const legacy = db
    .select({ postingId: legacyId.as("legacy_posting_id"), jobId: job.id })
    .from(job)
    .where(
      and(
        eq(job.candidateId, owner),
        sql`(${job.url} like 'https://www.linkedin.com/jobs/%' or ${job.url} like 'https://linkedin.com/jobs/%')`,
        isNotNull(legacyId),
        selectId(legacyId),
        hasEmployerSource,
      ),
    )
    .as("legacy");
  const id = sql<string>`coalesce(${leads.postingId}, ${checks.postingId}, ${legacy.postingId})`;
  const claimedId = sql`coalesce(${leads.jobId}, ${checks.jobId}, ${legacy.jobId})`;
  const sourceId = sql`coalesce(${claimedId}, ${jobSource.jobId})`;
  const batch = Math.max(32, Math.min(128, limit));
  const seen = new Set<string>();
  for (let offset = 0; ; offset += batch) {
    const rows = await db
      .select({
        postingId: id,
        jobId: job.id,
        checkedAt: checks.checkedAt,
        leadUrl: leads.employerUrl,
        captureUrl: checks.employerUrl,
        url: job.url,
        sources: linkedInSources,
        title: sql<string | null>`coalesce(${leads.title}, ${job.title})`,
        company: sql<string | null>`coalesce(${leads.company}, ${company.name})`,
        complete: sql<boolean>`${job.id} is not null and not ${needsPosting}`,
      })
      .from(leads)
      .fullJoin(checks, eq(checks.postingId, leads.postingId))
      .fullJoin(
        legacy,
        eq(legacy.postingId, sql`coalesce(${leads.postingId}, ${checks.postingId})`),
      )
      // A lead can be unlinked while a board already owns the destination.
      // Apply the same removal, liveness and age guards to that job too.
      .leftJoin(
        jobSource,
        and(
          eq(jobSource.candidateId, owner),
          eq(jobSource.url, sql`coalesce(${leads.employerUrl}, ${checks.employerUrl})`),
        ),
      )
      .leftJoin(job, and(eq(job.id, sourceId), eq(job.candidateId, owner)))
      .leftJoin(company, and(eq(company.id, job.companyId), eq(company.candidateId, owner)))
      .where(
        and(
          // One array parameter, even when a scan has already seen thousands of IDs.
          query.excluded?.length
            ? sql`${id} <> all(${sql.param(query.excluded)}::text[])`
            : undefined,
          // A board match can predate both link columns. Its owned posting
          // is a valid destination even if only the job ID was persisted.
          or(
            isNotNull(leads.employerUrl),
            isNotNull(checks.employerUrl),
            isNotNull(legacy.jobId),
            isNotNull(leads.jobId),
          ),
          or(isNull(leads.jobId), isNull(checks.jobId), eq(leads.jobId, checks.jobId)),
          or(isNull(legacy.jobId), eq(legacy.jobId, sourceId)),
          or(isNull(jobSource.jobId), eq(jobSource.jobId, sourceId)),
          query.started
            ? and(
                or(isNotNull(leads.employerUrl), isNotNull(checks.employerUrl)),
                or(isNull(checks.checkedAt), lt(checks.checkedAt, query.started)),
              )
            : undefined,
          or(
            isNull(sourceId),
            and(
              recentJob(now),
              query.includeComplete
                ? undefined
                : or(and(isNotNull(leads.postingId), isNull(leads.jobId)), needsPosting),
              notRemovedFromSaved,
              not(expiredFeed(now)),
            ),
          ),
        ),
      )
      .orderBy(sql`${checks.checkedAt} asc nulls first`, desc(leads.lastSeen), desc(id), job.id)
      .limit(batch)
      .offset(offset);
    const closed = await readClosedJobIds(
      db,
      owner,
      rows.flatMap((r) => (r.jobId ? [r.jobId] : [])),
    );
    for (const row of rows) {
      if (seen.has(row.postingId) || (row.jobId && closed.has(row.jobId))) continue;
      const url = employerJobUrl(
        row.leadUrl ?? row.captureUrl ?? postingUrl(row.url ?? "", row.sources),
      );
      if (!url || (row.captureUrl && employerJobUrl(row.captureUrl) !== url)) continue;
      if (row.sources && !selectedPosting(row.url ?? "", row.postingId)) continue;
      seen.add(row.postingId);
      output.push({ ...row, url });
      if (output.length >= limit) return output;
    }
    if (rows.length < batch) return output;
  }
}

export async function pendingLinkedInDetails(
  db: Db,
  owner: CandidateId,
  now: Date,
  limit: number,
  excluded: readonly string[] = [],
) {
  const rows = await storedPostings(db, owner, now, limit, { excluded });
  return rows.map(({ postingId, url, title, company }) => ({ postingId, url, title, company }));
}

export async function knownLinkedInUrl(db: Db, owner: CandidateId, postingId: string, now: Date) {
  const [row] = await storedPostings(db, owner, now, 1, { id: postingId });
  return row?.url ?? null;
}

// A completed import can predate the first saved resume or preferences.
// Retry its score locally, without asking Chrome to read the posting again.
export async function unscoredLinkedInJobs(db: Db, owner: CandidateId, now: Date) {
  const rows = await db
    .select({ jobId: job.id, url: job.url, sources: linkedInSources, postingId: legacyId })
    .from(job)
    .leftJoin(fitScore, and(eq(fitScore.jobId, job.id), eq(fitScore.candidateId, job.candidateId)))
    .where(
      and(
        eq(job.candidateId, owner),
        recentJob(now),
        eq(job.status, "ready"),
        sql`coalesce(${job.description}, '') <> ''`,
        or(
          and(isNotNull(legacyId), hasEmployerSource),
          sql`exists (select 1 from ${alertLead} where ${alertLead.jobId} = ${job.id} and ${visibleListings(owner, now)})`,
          sql`exists (select 1 from ${postingCheck} where ${postingCheck.jobId} = ${job.id} and ${postingCheck.candidateId} = ${owner})`,
        ),
        isNull(fitScore.jobId),
        notRemovedFromSaved,
        not(expiredFeed(now)),
      ),
    )
    .orderBy(desc(job.firstSeenAt), job.id);
  const closed = await readClosedJobIds(
    db,
    owner,
    rows.map((r) => r.jobId),
  );
  return rows
    .filter(
      (row) =>
        !closed.has(row.jobId) &&
        (!row.postingId || selectedPosting(row.url, row.postingId)) &&
        employerJobUrl(postingUrl(row.url, row.sources)),
    )
    .map((row) => row.jobId);
}

// Pick one posting at a time from the live window. This also picks up older
// successful email imports for which the worker correctly skips another read.
// Misses move to the back of the next run rather than starving unseen cards.
export async function nextAlertLink(db: Db, owner: CandidateId, started: Date, now: Date) {
  const [next] = await db
    .select({ postingId: alertLead.postingId, checkedAt: postingCheck.checkedAt })
    .from(alertLead)
    .leftJoin(
      postingCheck,
      and(
        eq(postingCheck.candidateId, alertLead.candidateId),
        eq(postingCheck.postingId, alertLead.postingId),
      ),
    )
    .where(
      and(
        visibleListings(owner, now),
        isNull(alertLead.jobId),
        // Known links (including older link-only cards) pass through
        // storedPostings so closed, removed or stale jobs stay excluded.
        isNull(alertLead.employerUrl),
        isNull(postingCheck.jobId),
        or(isNull(postingCheck.checkedAt), lt(postingCheck.checkedAt, started)),
      ),
    )
    .orderBy(
      sql`${postingCheck.checkedAt} asc nulls first`,
      desc(alertLead.lastSeen),
      desc(alertLead.postingId),
    )
    .limit(1);
  if (next && !next.checkedAt) return next.postingId;
  const [saved, captured] = await Promise.all([
    legacyPosting(db, owner, now, { started }),
    storedPostings(db, owner, now, 1, { started }),
  ]);
  // Older Save this job captures share the retry order. A long tail of
  // expired email destinations must not starve an earlier incomplete save.
  let first: { postingId: string; checkedAt: Date | null } | undefined = next;
  for (const row of [saved, ...captured]) {
    if (row && (!first || (row.checkedAt?.getTime() ?? 0) < (first.checkedAt?.getTime() ?? 0)))
      first = row;
  }
  return first?.postingId ?? null;
}

// The extension's explicit Save and the one-ID-at-a-time check both use the
// normal job write path. No email body, model call or remote fetch here.
export type LinkedInPosting = {
  fields: (fallbackLocation: string | null) => JobFields;
  matches: (prior: string) => boolean;
  source: JobSourceInput;
};

// A concurrent board save can win after we read the alert. Recheck any
// existing source before updating details or associating it with the alert.
async function reusableSource(
  db: Db,
  owner: CandidateId,
  posting: LinkedInPosting,
  jobId: string,
  now: Date,
  explicit: boolean,
) {
  const hits = await employerSourceJobs(db, owner, posting.source);
  const [hit] = hits;
  if (!hit || hits.length !== 1 || hit.jobId !== jobId || !posting.matches(hit.sourceUrl))
    return false;
  if (explicit) return true;
  if (hit.removed) return false;
  const [current] = await db
    .select({ id: job.id })
    .from(job)
    .where(
      and(eq(job.candidateId, owner), eq(job.id, jobId), recentJob(now), not(expiredFeed(now))),
    );
  return current && !(await readClosedJobIds(db, owner, [jobId])).has(jobId);
}

export async function saveLinkedInJob(
  db: Db,
  owner: CandidateId,
  postingId: string,
  raw: string | null,
  now: Date,
  posting?: LinkedInPosting,
  explicit = false,
): Promise<{ linked: boolean; saved: SaveResult | null; conflict?: true }> {
  const url = raw === null ? null : employerJobUrl(raw);
  const miss = { linked: false, saved: null };
  if (raw !== null && !url) return miss;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`linkedin-capture:${owner}`}))`);
    const where = and(visibleListings(owner, now), eq(alertLead.postingId, postingId));
    const [lead] = await tx.select().from(alertLead).where(where).for("update");
    const legacy = await legacyPosting(tx, owner, now, { id: postingId });
    const [capture] = legacy
      ? []
      : await storedPostings(tx, owner, now, 1, { id: postingId, includeComplete: true });
    // A board match or a completed Save may have won while Chrome was reading.
    if (!explicit && !legacy && (!capture || capture.complete) && (!lead || lead.jobId))
      return miss;
    if (!explicit && !legacy && !capture && lead?.employerUrl) return miss;
    const previous = capture?.url ?? lead?.employerUrl;
    const compatible = [capture?.url, lead?.employerUrl].every(
      (value) => !value || value === url || posting?.matches(value),
    );
    const previousId = legacy?.jobId ?? capture?.jobId;
    const sameJob = !lead?.jobId || lead.jobId === previousId;
    if (explicit && (!compatible || !sameJob)) return { ...miss, conflict: true };
    let conflict = false;
    const extracted = posting?.fields(lead?.location ?? null);
    if (url && posting && extracted?.description && compatible && sameJob) {
      const [stored] =
        previousId && (!extracted.title || !extracted.company)
          ? await tx
              .select({ title: job.title, company: company.name })
              .from(job)
              .leftJoin(company, eq(job.companyId, company.id))
              .where(and(eq(job.candidateId, owner), eq(job.id, previousId)))
          : [];
      const fields = {
        ...extracted,
        title: extracted.title ?? lead?.title ?? stored?.title ?? null,
        company: extracted.company ?? lead?.company ?? stored?.company ?? null,
      };
      if (fields.title && fields.company) {
        const save = () =>
          saveIngestedJob(tx, {
            candidateId: owner,
            fields,
            source: posting.source,
            mergeInto: previousId ?? null,
            firstSeenAt: lead?.lastSeen ?? now,
          });
        // The board poll can commit the same source while this save is
        // inserting it. The savepoint rolls back that one insert. Re-read
        // the winner once, without repeating the browser visit.
        const saved = await save().catch((error: unknown) => {
          if (!error || !isUniqueViolation(error)) throw error;
          return save();
        });
        // An exact source already on a board wins over a new row. Never
        // replace fields from that board, earlier edits or an application.
        conflict =
          saved.status === "unchanged" &&
          ((!!previousId && saved.jobId !== previousId) ||
            !(await reusableSource(tx, owner, posting, saved.jobId, now, explicit)));
        if (!conflict) {
          if (saved.status !== "created") await completePosting(tx, owner, saved.jobId, fields);
          await linkAlert(tx, owner, postingId, saved.jobId, lead?.employerUrl ?? url, now);
          return { linked: !previous, saved };
        }
      }
    }
    if (explicit) return conflict ? { ...miss, conflict: true } : miss;
    // URL-only clients still work. Remember every attempt so this scan
    // never issues the same ID twice. A later click can retry a missing body.
    const recovered =
      legacy && url && compatible && sameJob && !conflict
        ? { jobId: legacy.jobId, employerUrl: url }
        : {};
    await tx
      .insert(postingCheck)
      .values({ candidateId: owner, postingId, checkedAt: now, ...recovered })
      .onConflictDoUpdate({
        target: [postingCheck.candidateId, postingCheck.postingId],
        set: { checkedAt: now, ...recovered },
        setWhere: legacy ? isNull(postingCheck.jobId) : undefined,
      });
    if (conflict) return miss;
    if (lead && !lead.jobId && !lead.employerUrl && url && compatible) {
      await tx.update(alertLead).set({ employerUrl: url }).where(where);
      return { linked: true, saved: null };
    }
    return { linked: "jobId" in recovered, saved: null };
  });
}

export async function recordAlertLink(
  db: Db,
  owner: CandidateId,
  postingId: string,
  raw: string | null,
  now: Date,
) {
  return (await saveLinkedInJob(db, owner, postingId, raw, now)).linked;
}

// Count only usable destinations. Matching and closed-job rules mirror Jobs,
// without loading job descriptions, Gmail bodies or fit data on every poll.
export async function alertLinkCounts(db: Db, owner: CandidateId, now: Date) {
  const rows = await db
    .select({
      jobId: alertLead.jobId,
      employerUrl: alertLead.employerUrl,
      url: job.url,
      sources: linkedInSources,
      expired: expiredFeed(now),
      incomplete: sql<boolean>`${job.status} = 'draft' or (${alertLead.employerUrl} is not null and coalesce(${job.description}, '') = '')`,
    })
    .from(alertLead)
    .leftJoin(job, and(eq(job.id, alertLead.jobId), eq(job.candidateId, alertLead.candidateId)))
    .where(visibleListings(owner, now))
    .orderBy(desc(alertLead.lastSeen), desc(alertLead.postingId));
  const closed = await readClosedJobIds(
    db,
    owner,
    rows.flatMap((r) => (r.jobId ? [r.jobId] : [])),
  );
  const ids = new Set<string>(),
    urls = new Set<string>();
  let pending = 0;
  for (const row of rows) {
    if (row.expired || (row.jobId && (closed.has(row.jobId) || ids.has(row.jobId)))) continue;
    const url =
      (row.employerUrl && employerJobUrl(row.employerUrl)) ||
      (row.url && employerJobUrl(postingUrl(row.url, row.sources)));
    if (url) {
      urls.add(url);
      if (row.jobId) ids.add(row.jobId);
    }
    if (!row.jobId || row.incomplete) pending++;
  }
  return { ready: urls.size, pending };
}
