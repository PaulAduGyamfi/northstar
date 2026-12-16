import { type CandidateId, employerJobUrl } from "@northstar/domain";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { readClosedJobIds } from "./liveness-write.js";
import { alertLead, alertReceipt, company, job, jobChannel, postingCheck } from "./schema.js";

type Card = Pick<typeof alertLead.$inferSelect, "postingId" | "company" | "title" | "location">;
const cardFields = {
  postingId: alertLead.postingId,
  company: alertLead.company,
  title: alertLead.title,
  location: alertLead.location,
};
export const alertSince = (now: Date) => new Date(now.getTime() - 30 * 86_400_000);

export async function alertReceipts(db: Db, owner: CandidateId, now: Date) {
  return db
    .select({ digest: alertReceipt.digest, cards: alertReceipt.cards })
    .from(alertReceipt)
    .where(and(eq(alertReceipt.candidateId, owner), gte(alertReceipt.receivedAt, alertSince(now))));
}

// Concurrent inbox runs can race. Only the winner counts a message and stores its leads.
export async function saveAlert(
  db: Db,
  candidateId: CandidateId,
  digest: string,
  receivedAt: Date,
  cards: Card[] | null,
  previousDigest?: string,
) {
  return db.transaction(async (tx) => {
    const count = cards?.length ?? -1;
    // Rotate a prior parser's receipt in place. Keep the old date and totals
    // when a delivery is no longer readable. A recovered delivery replaces
    // the previous attempt time with Gmail's actual receive time.
    const written = previousDigest
      ? await tx
          .update(alertReceipt)
          .set({
            digest,
            receivedAt: cards ? receivedAt : undefined,
            cards: sql`greatest(${alertReceipt.cards}, ${count})`,
          })
          .where(
            and(eq(alertReceipt.candidateId, candidateId), eq(alertReceipt.digest, previousDigest)),
          )
          .returning({ digest: alertReceipt.digest })
      : await tx
          .insert(alertReceipt)
          .values({ candidateId, digest, receivedAt, cards: count })
          .onConflictDoNothing()
          .returning({ digest: alertReceipt.digest });
    if (!written.length || !cards?.length) return [];
    // A repeat can extend lastSeen but cannot replace the stored employer
    // or title. Match only the winning transaction's committed card details.
    // Serialize only the two import paths for this owner. A capture before
    // mail must survive a restart, without creating a synthetic Gmail alert.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`linkedin-capture:${candidateId}`}))`,
    );
    const captures = await tx
      .select()
      .from(postingCheck)
      .where(
        and(
          eq(postingCheck.candidateId, candidateId),
          inArray(
            postingCheck.postingId,
            cards.map((c) => c.postingId),
          ),
        ),
      );
    const byId = new Map(captures.map((c) => [c.postingId, c]));
    const saved = await tx
      .insert(alertLead)
      .values(
        cards.map(({ postingId, company, title, location }) => ({
          postingId,
          company,
          title,
          location,
          candidateId,
          jobId: byId.get(postingId)?.jobId,
          employerUrl: byId.get(postingId)?.employerUrl,
          lastSeen: receivedAt,
        })),
      )
      .onConflictDoUpdate({
        target: [alertLead.candidateId, alertLead.postingId],
        set: { lastSeen: sql`excluded.last_seen` },
        setWhere: sql`excluded.last_seen > ${alertLead.lastSeen}`,
      })
      .returning({ ...cardFields, jobId: alertLead.jobId });
    const channelRows = saved.flatMap(({ jobId }) =>
      jobId ? [{ candidateId, jobId, channel: "feed" }] : [],
    );
    if (channelRows.length) await tx.insert(jobChannel).values(channelRows).onConflictDoNothing();
    return saved.map(({ postingId, company, title, location }) => ({
      postingId,
      company,
      title,
      location,
    }));
  });
}

export function pendingAlerts(db: Db, owner: CandidateId, now: Date) {
  return db
    .select(cardFields)
    .from(alertLead)
    .where(
      and(
        eq(alertLead.candidateId, owner),
        gte(alertLead.lastSeen, alertSince(now)),
        isNull(alertLead.jobId),
      ),
    );
}

export async function alertTargets(db: Db, owner: CandidateId) {
  const closed = await readClosedJobIds(db, owner);
  const rows = await db
    .select({ id: job.id, company: company.name, title: job.title, location: job.location })
    .from(job)
    .innerJoin(company, eq(job.companyId, company.id))
    .innerJoin(jobChannel, eq(jobChannel.jobId, job.id))
    .where(
      and(eq(job.candidateId, owner), eq(job.status, "ready"), eq(jobChannel.channel, "direct")),
    );
  return rows.filter((row) => !closed.has(row.id));
}

// Add historical syndication evidence without changing any job fields or application state.
export async function linkAlert(
  db: Db,
  candidateId: CandidateId,
  postingId: string,
  jobId: string,
  capturedUrl?: string,
  checkedAt = new Date(),
) {
  // A title/location match must never pair one job’s grade or application
  // with another job’s URL. Enforce this even if Chrome finishes mid-match.
  const employerUrl = capturedUrl ? (employerJobUrl(capturedUrl) ?? undefined) : undefined;
  if (capturedUrl !== undefined && !employerUrl) return;
  await db.transaction(async (tx) => {
    if (employerUrl) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`linkedin-capture:${candidateId}`}))`,
      );
      await tx
        .insert(postingCheck)
        .values({ candidateId, postingId, checkedAt, jobId, employerUrl })
        .onConflictDoUpdate({
          target: [postingCheck.candidateId, postingCheck.postingId],
          set: { jobId, employerUrl, checkedAt },
        });
    }
    const linked = await tx
      .update(alertLead)
      .set({ jobId, employerUrl })
      .where(
        and(
          eq(alertLead.candidateId, candidateId),
          eq(alertLead.postingId, postingId),
          isNull(alertLead.jobId),
          employerUrl
            ? undefined
            : or(
                isNull(alertLead.employerUrl),
                eq(
                  alertLead.employerUrl,
                  tx
                    .select({ url: job.url })
                    .from(job)
                    .where(and(eq(job.id, jobId), eq(job.candidateId, candidateId))),
                ),
              ),
        ),
      )
      .returning({ id: alertLead.jobId });
    if (linked.length)
      await tx
        .insert(jobChannel)
        .values({ candidateId, jobId, channel: "feed" })
        .onConflictDoNothing();
  });
}

export function visibleListings(owner: CandidateId, now: Date) {
  return and(
    eq(alertLead.candidateId, owner),
    gte(alertLead.lastSeen, alertSince(now)),
    lte(alertLead.lastSeen, now),
    sql`${alertLead.postingId} ~ '^[1-9][0-9]{0,19}$'`,
  );
}

// Only the signed-in Jobs views need the card fields. Progress and
// scheduled imports continue to read IDs and counts alone.
export async function alertCoverage(
  db: Db,
  owner: CandidateId,
  now: Date,
  includeListings: boolean | "older" = false,
) {
  const where = visibleListings(owner, now);
  // A newly received alert can point to an older posting. Include linked
  // jobs regardless of receipt date, but never expand the scan or its totals.
  const older = includeListings === "older";
  const cards = older
    ? and(
        eq(alertLead.candidateId, owner),
        lte(alertLead.lastSeen, now),
        sql`${alertLead.postingId} ~ '^[1-9][0-9]{0,19}$'`,
        or(
          isNotNull(alertLead.jobId),
          and(isNotNull(alertLead.employerUrl), lt(alertLead.lastSeen, alertSince(now))),
        ),
      )
    : where;
  const listings = includeListings
    ? await db
        .select({
          jobId: alertLead.jobId,
          ...cardFields,
          seen: alertLead.lastSeen,
          employerUrl: alertLead.employerUrl,
          checkedAt: postingCheck.checkedAt,
          incomplete: sql<boolean>`${alertLead.employerUrl} is not null and coalesce(${job.description}, '') = ''`,
        })
        .from(alertLead)
        .leftJoin(job, and(eq(job.candidateId, alertLead.candidateId), eq(job.id, alertLead.jobId)))
        .leftJoin(
          postingCheck,
          and(
            eq(postingCheck.candidateId, alertLead.candidateId),
            eq(postingCheck.postingId, alertLead.postingId),
          ),
        )
        .where(cards)
        .orderBy(desc(alertLead.lastSeen), desc(alertLead.postingId))
    : undefined;
  const leads =
    (older ? undefined : listings) ??
    (await db.select({ jobId: alertLead.jobId }).from(alertLead).where(where));
  // Read receipts second. A concurrent committed batch can only increase the total.
  const [counts] = await db
    .select({
      messages: sql<number>`count(*)::int`,
      cards: sql<number>`coalesce(sum(${alertReceipt.cards}),0)::int`,
    })
    .from(alertReceipt)
    .where(
      and(
        eq(alertReceipt.candidateId, owner),
        gte(alertReceipt.receivedAt, alertSince(now)),
        gte(alertReceipt.cards, 0),
      ),
    );
  const jobIds = new Set(leads.flatMap((l) => (l.jobId ? [l.jobId] : [])));
  return {
    messages: counts?.messages ?? 0,
    unique: leads.length,
    duplicates: (counts?.cards ?? 0) - leads.length,
    jobIds,
    ...(listings
      ? {
          listings: listings.map(({ checkedAt, incomplete, ...row }) => ({
            ...(incomplete && row.jobId ? { incomplete: true as const } : {}),
            ...row,
            ...(checkedAt ? { checked: true as const } : {}),
          })),
        }
      : {}),
  };
}
