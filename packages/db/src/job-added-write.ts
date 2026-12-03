import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { domainEvent, job } from "./schema.js";

// Jobs Paul added himself (NS-338): "Add a job you found" records it once per job, so Jobs can
// always show them, whatever their status, score or place in the ranking. No table of its own:
// one domain event per job, keyed by the job, like the fresh-job alerts (NS-163). Its feed line is
// its own reason, a fixed sentence.
export const JOB_ADDED_BY_YOU = "job.added_by_you";
export const MAX_ADDED_BY_YOU = 50;

const keyOf = (jobId: string) => `${JOB_ADDED_BY_YOU}:${jobId}`;

// Records that Paul added this job, once: a repeat (the same link added again) stores nothing.
// Only the candidate's own job; ids only, never a title, company or URL.
export async function recordJobAddedByUser(
  db: Db,
  input: { candidateId: CandidateId; jobId: string; now?: Date },
): Promise<"recorded" | "exists" | "not_found"> {
  const [own] = await db
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.candidateId, input.candidateId), eq(job.id, input.jobId)));
  if (!own) return "not_found";
  const [row] = await db
    .insert(domainEvent)
    .values({
      id: randomUUID(),
      candidateId: input.candidateId,
      aggregate: `job:${input.jobId}`,
      type: JOB_ADDED_BY_YOU,
      actor: "user",
      reason: "You added a job",
      inputsSummary: "",
      payload: { jobId: input.jobId },
      links: [],
      traceId: null,
      idempotencyKey: keyOf(input.jobId),
      occurredAt: input.now ?? new Date(),
    })
    .onConflictDoNothing({ target: [domainEvent.candidateId, domainEvent.idempotencyKey] })
    .returning({ id: domainEvent.id });
  return row ? "recorded" : "exists";
}

// The jobs Paul added, newest first, at most MAX_ADDED_BY_YOU, with when he first added each (the
// event is stored once per job, so pasting the same link again doesn't move it up). Ids only.
export async function readJobsAddedByUser(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<{ jobId: string; addedAt: Date }[]> {
  const rows = await db
    .select({ aggregate: domainEvent.aggregate, at: domainEvent.occurredAt })
    .from(domainEvent)
    .where(and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, JOB_ADDED_BY_YOU)))
    .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.aggregate))
    .limit(MAX_ADDED_BY_YOU);
  return rows
    .filter((r) => r.aggregate.startsWith("job:"))
    .map((r) => ({ jobId: r.aggregate.slice("job:".length), addedAt: r.at }));
}
