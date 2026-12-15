import type { CandidateId } from "@northstar/domain";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { readClosedJobIds } from "./liveness-write.js";
import { alertLead, alertReceipt, company, job, jobChannel } from "./schema.js";

type Card = Pick<typeof alertLead.$inferSelect, "postingId" | "company" | "title" | "location">;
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
    if (!written.length || !cards?.length) return;
    await tx
      .insert(alertLead)
      .values(cards.map((c) => ({ ...c, candidateId, lastSeen: receivedAt })))
      .onConflictDoUpdate({
        target: [alertLead.candidateId, alertLead.postingId],
        set: { lastSeen: sql`excluded.last_seen` },
        setWhere: sql`excluded.last_seen > ${alertLead.lastSeen}`,
      });
  });
}

export function pendingAlerts(db: Db, owner: CandidateId, now: Date) {
  return db
    .select({
      postingId: alertLead.postingId,
      company: alertLead.company,
      title: alertLead.title,
      location: alertLead.location,
    })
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
) {
  await db.transaction(async (tx) => {
    const linked = await tx
      .update(alertLead)
      .set({ jobId })
      .where(
        and(
          eq(alertLead.candidateId, candidateId),
          eq(alertLead.postingId, postingId),
          isNull(alertLead.jobId),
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

export async function alertCoverage(db: Db, owner: CandidateId, now: Date) {
  const leads = await db
    .select({ jobId: alertLead.jobId })
    .from(alertLead)
    .where(and(eq(alertLead.candidateId, owner), gte(alertLead.lastSeen, alertSince(now))));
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
  };
}
