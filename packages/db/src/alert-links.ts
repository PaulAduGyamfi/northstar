import { type CandidateId, employerJobUrl } from "@northstar/domain";
import { and, desc, eq, isNotNull, isNull, lt, not, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { notRemovedFromSaved } from "./job-added-write.js";
import { linkedInSources, postingUrl } from "./job-posting-link.js";
import { alertSince, visibleListings } from "./linkedin-alerts.js";
import { readClosedJobIds } from "./liveness-write.js";
import { alertLead, job, jobChannel, postingCheck } from "./schema.js";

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
        isNull(alertLead.employerUrl),
        or(isNull(postingCheck.checkedAt), lt(postingCheck.checkedAt, started)),
      ),
    )
    .orderBy(
      sql`${postingCheck.checkedAt} asc nulls first`,
      desc(alertLead.lastSeen),
      desc(alertLead.postingId),
    )
    .limit(1);
  const nextCheck = next?.checkedAt;
  if (next && !nextCheck) return next.postingId;
  const saved = await legacyPosting(db, owner, now, { started });
  return saved && (!saved.checkedAt || !nextCheck || saved.checkedAt < nextCheck)
    ? saved.postingId
    : (next?.postingId ?? null);
}

// A scan result is a link only. Never create a job, mark it as an employer
// match, or overwrite a capture, paste or direct match that arrived in flight.
export async function recordAlertLink(
  db: Db,
  owner: CandidateId,
  postingId: string,
  raw: string | null,
  now: Date,
) {
  const where = and(
    visibleListings(owner, now),
    eq(alertLead.postingId, postingId),
    isNull(alertLead.jobId),
    isNull(alertLead.employerUrl),
  );
  if (raw !== null) {
    const employerUrl = employerJobUrl(raw);
    if (!employerUrl) return false;
    return db.transaction(async (tx) => {
      const legacy = await legacyPosting(tx, owner, now, { id: postingId });
      let linked = false;
      if (legacy) {
        const values = { checkedAt: now, jobId: legacy.jobId, employerUrl };
        const rows = await tx
          .insert(postingCheck)
          .values({ candidateId: owner, postingId, ...values })
          .onConflictDoUpdate({
            target: [postingCheck.candidateId, postingCheck.postingId],
            set: values,
            setWhere: isNull(postingCheck.jobId),
          })
          .returning({ id: postingCheck.jobId });
        linked = rows.length > 0;
      }
      const [saved] = await tx
        .update(alertLead)
        .set({ employerUrl })
        .where(where)
        .returning({ id: alertLead.postingId });
      return linked || saved !== undefined;
    });
  }
  await db.transaction(async (tx) => {
    const [lead] = await tx
      .select({ id: alertLead.postingId })
      .from(alertLead)
      .where(where)
      .limit(1);
    if (!lead && !(await legacyPosting(tx, owner, now, { id: postingId }))) return;
    await tx
      .insert(postingCheck)
      .values({ candidateId: owner, postingId, checkedAt: now })
      .onConflictDoUpdate({
        target: [postingCheck.candidateId, postingCheck.postingId],
        set: { checkedAt: now },
        setWhere: isNull(postingCheck.jobId),
      });
  });
  return false;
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
    } else if (!row.jobId) pending++;
  }
  return { ready: urls.size, pending };
}
