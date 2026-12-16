import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { domainEvent, job } from "./schema.js";

export const JOB_ADDED_BY_YOU = "job.added_by_you";
const REMOVED = "job.removed_from_saved";
// Apply the same latest-event rule as readSavedJobs to a candidate job in SQL.
export const notRemovedFromSaved = sql`(select ${domainEvent.type} from ${domainEvent}
  where ${domainEvent.candidateId} = ${job.candidateId} and ${domainEvent.aggregate} = 'job:' || ${job.id}::text
    and ${domainEvent.type} in (${JOB_ADDED_BY_YOU}, ${REMOVED})
  order by ${domainEvent.position} desc limit 1) is distinct from ${REMOVED}`;
export const MAX_ADDED_BY_YOU = 50;
const changes = (owner: CandidateId) =>
  and(eq(domainEvent.candidateId, owner), inArray(domainEvent.type, [JOB_ADDED_BY_YOU, REMOVED]));

type Input = { candidateId: CandidateId; jobId: string; now?: Date };

// Only membership in Saved jobs changes. Serialize on the owned job so a retry
// cannot add a second event or race a fresh save. Source drafts start visible.
async function setSaved(db: Db, input: Input, saved: boolean) {
  return db.transaction(async (tx) => {
    const [own] = await tx
      .select({ id: job.id, status: job.status })
      .from(job)
      .where(and(eq(job.candidateId, input.candidateId), eq(job.id, input.jobId)))
      .for("no key update");
    if (!own) return "not_found" as const;
    const aggregate = `job:${own.id}`;
    const [last] = await tx
      .select({ type: domainEvent.type, id: domainEvent.id })
      .from(domainEvent)
      .where(and(changes(input.candidateId), eq(domainEvent.aggregate, aggregate)))
      .orderBy(desc(domainEvent.position))
      .limit(1);
    const type = saved ? JOB_ADDED_BY_YOU : REMOVED;
    if (last?.type === type) return "exists" as const;
    if (!saved && !last && own.status !== "draft") return "not_found" as const;
    await tx.insert(domainEvent).values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate,
      type,
      actor: "user",
      reason: saved ? "You added a job" : "You removed a job from Saved jobs",
      inputsSummary: "",
      payload: { jobId: own.id },
      links: [],
      traceId: null,
      idempotencyKey: `${type}:${own.id}${last ? `:${last.id}` : ""}`,
      occurredAt: input.now ?? new Date(),
    });
    return "recorded" as const;
  });
}

export const recordJobAddedByUser = (db: Db, input: Input) => setSaved(db, input, true);
export const removeSavedJob = (db: Db, input: Input) => setSaved(db, input, false);

// Use the latest event by position, even when two changes have the same clock time.
// Paginated Jobs needs the full membership set before it can filter and sort.
export async function readSavedJobs(
  db: Pick<Db, "selectDistinctOn">,
  candidateId: CandidateId,
  scope: "recent" | "all" = "recent",
) {
  const rows = await db
    .selectDistinctOn([domainEvent.aggregate], {
      aggregate: domainEvent.aggregate,
      type: domainEvent.type,
      at: domainEvent.occurredAt,
    })
    .from(domainEvent)
    .where(changes(candidateId))
    .orderBy(domainEvent.aggregate, desc(domainEvent.position));
  const removed = new Set<string>();
  const added: { jobId: string; addedAt: Date }[] = [];
  for (const row of rows) {
    if (!row.aggregate.startsWith("job:")) continue;
    const jobId = row.aggregate.slice(4);
    if (row.type === REMOVED) removed.add(jobId);
    else added.push({ jobId, addedAt: row.at });
  }
  added.sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime() || b.jobId.localeCompare(a.jobId));
  return { added: scope === "all" ? added : added.slice(0, MAX_ADDED_BY_YOU), removed };
}

export async function readJobsAddedByUser(
  db: Pick<Db, "selectDistinctOn">,
  candidateId: CandidateId,
) {
  return (await readSavedJobs(db, candidateId)).added;
}
