import { type CandidateId, employerJobUrl } from "@northstar/domain";
import { and, desc, eq, isNotNull, isNull, lt, not, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { notRemovedFromSaved } from "./job-added-write.js";
import { linkedInSources, postingUrl } from "./job-posting-link.js";
import {
  completePosting,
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
          sql`coalesce(${job.postedAt}, ${job.firstSeenAt}) between ${alertSince(now).toISOString()}::timestamptz and ${now.toISOString()}::timestamptz`,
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
      const selected = URL.parse(row.url)?.searchParams.getAll("currentJobId");
      if (!selected || selected.length > 1 || (selected.length && selected[0] !== row.postingId))
        continue;
      if (!closed.has(row.jobId) && !row.sources?.some((url) => employerJobUrl(url))) return row;
    }
    if (rows.length < batch) return null;
  }
}

// A legacy save can have a visible link in postingCheck without an
// employer source. Package preparation reads jobSource, so repair those too.
const needsPosting = sql<boolean>`(${job.status} = 'draft' or coalesce(${job.description}, '') = ''
  or (${legacyId} is not null and not exists (
    select 1 from ${jobSource}
    where ${jobSource.candidateId} = ${job.candidateId} and ${jobSource.jobId} = ${job.id}
    and ${jobSource.url} ~* '^https://' and ${jobSource.url} !~* '^https://([a-z0-9-]+[.])*(linkedin[.]com|lnkd[.]in)[.]?/'
  )))`;

// A previous Save this job can have a destination and a draft, even before
// Gmail has seen the ID. Only revisit those still missing posting data.
async function priorCapture(
  db: Db,
  owner: CandidateId,
  now: Date,
  query: { started: Date } | { id: string },
) {
  const batch = 32;
  for (let offset = 0; ; offset += batch) {
    const rows = await db
      .select({
        jobId: job.id,
        postingId: postingCheck.postingId,
        employerUrl: postingCheck.employerUrl,
        checkedAt: postingCheck.checkedAt,
        complete: sql<boolean>`not ${needsPosting}`,
      })
      .from(postingCheck)
      .innerJoin(
        job,
        and(eq(job.id, postingCheck.jobId), eq(job.candidateId, postingCheck.candidateId)),
      )
      .where(
        and(
          eq(postingCheck.candidateId, owner),
          "id" in query
            ? eq(postingCheck.postingId, query.id)
            : lt(postingCheck.checkedAt, query.started),
          "id" in query ? undefined : needsPosting,
          sql`coalesce(${job.postedAt}, ${job.firstSeenAt}) between ${alertSince(now).toISOString()}::timestamptz and ${now.toISOString()}::timestamptz`,
          notRemovedFromSaved,
          not(expiredFeed(now)),
        ),
      )
      .orderBy(postingCheck.checkedAt, postingCheck.postingId)
      .limit(batch)
      .offset(offset);
    const closed = await readClosedJobIds(
      db,
      owner,
      rows.map((r) => r.jobId),
    );
    const hit = rows.find((r) => !closed.has(r.jobId));
    if (hit || rows.length < batch) return hit;
  }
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
        // Earlier versions stored a link but no job. Revisit those too.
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
    priorCapture(db, owner, now, { started }),
  ]);
  // Older Save this job captures share the retry order. A long tail of
  // expired email destinations must not starve an earlier incomplete save.
  let first: { postingId: string; checkedAt: Date | null } | undefined = next;
  for (const row of [saved, captured]) {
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
    const capture = legacy ? undefined : await priorCapture(tx, owner, now, { id: postingId });
    // A board match or a completed Save may have won while Chrome was reading.
    if (!explicit && !legacy && (!capture || capture.complete) && (!lead || lead.jobId))
      return miss;
    const previous = capture?.employerUrl ?? lead?.employerUrl;
    const compatible = [capture?.employerUrl, lead?.employerUrl].every(
      (value) => !value || value === url || posting?.matches(value),
    );
    const previousId = legacy?.jobId ?? capture?.jobId;
    const sameJob = !lead?.jobId || !previousId || lead.jobId === previousId;
    if (explicit && (!compatible || !sameJob)) return { ...miss, conflict: true };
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
        if (saved.status !== "created") await completePosting(tx, owner, saved.jobId, fields);
        await linkAlert(tx, owner, postingId, saved.jobId, lead?.employerUrl ?? url, now);
        return { linked: !previous, saved };
      }
    }
    if (explicit) return miss;
    // URL-only clients still work. Remember every attempt so this scan
    // never issues the same ID twice. A later click can retry a missing body.
    const recovered = legacy && url && compatible ? { jobId: legacy.jobId, employerUrl: url } : {};
    await tx
      .insert(postingCheck)
      .values({ candidateId: owner, postingId, checkedAt: now, ...recovered })
      .onConflictDoUpdate({
        target: [postingCheck.candidateId, postingCheck.postingId],
        set: { checkedAt: now, ...recovered },
        setWhere: legacy ? isNull(postingCheck.jobId) : undefined,
      });
    if (lead && !lead.jobId && !lead.employerUrl && url) {
      await tx.update(alertLead).set({ employerUrl: url }).where(where);
      return { linked: true, saved: null };
    }
    return { linked: Boolean(legacy && url && compatible), saved: null };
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
