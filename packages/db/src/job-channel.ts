import type { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { jobChannel } from "./schema.js";

// Each successful board read contributes at most one observation per job and channel.
// The composite foreign key rejects a job belonging to another candidate.
export async function recordJobChannel(
  db: Db,
  candidateId: CandidateId,
  channel: "direct" | "feed",
  ids: string[],
  expiry: ReadonlyMap<string, Date> = new Map(),
) {
  if (!ids.length) return;
  const insert = db
    .insert(jobChannel)
    .values(
      ids.map((jobId) => ({ candidateId, jobId, channel, expiresAt: expiry.get(jobId) ?? null })),
    );
  if (!expiry.size) {
    await insert.onConflictDoNothing();
    return;
  }
  // A later extension may restore a feed match. Never shorten it on an older syndication.
  await insert.onConflictDoUpdate({
    target: [jobChannel.candidateId, jobChannel.jobId, jobChannel.channel],
    set: { expiresAt: sql`excluded.expires_at` },
    setWhere: sql`excluded.expires_at is not null and (${jobChannel.expiresAt} is null or excluded.expires_at > ${jobChannel.expiresAt})`,
  });
}

// Unknown history never counts as direct. The jobs endpoint intersects this with open jobs.
export async function readDirectOnly(db: Db, candidateId: CandidateId): Promise<Set<string>> {
  const rows = await db
    .select({ id: jobChannel.jobId })
    .from(jobChannel)
    .where(eq(jobChannel.candidateId, candidateId))
    .groupBy(jobChannel.jobId)
    .having(sql`bool_and(${jobChannel.channel} = 'direct')`);
  return new Set(rows.map((r) => r.id));
}
