import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, count, eq, gte } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { domainEvent } from "./schema.js";

// Requests to the job-data provider (NS-514), counted against Paul's daily and monthly caps. The
// provider's plan is a quota of requests, so every request that went out counts, whatever its
// answer. No table: one event per request by `system`, the endpoint only (never a query, key or
// posting), counted by its time.
export const JOB_DATA_REQUESTED = "source.job_data_requested";

// Records one request just before it is sent, so a crash after sending still counts it.
export async function recordJobDataRequest(
  db: Db,
  input: { candidateId: CandidateId; endpoint: string; now?: Date },
): Promise<void> {
  await inSpan("source.job_data_requested", {}, (span) =>
    db.transaction(async (tx) => {
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `candidate:${input.candidateId}`,
        type: JOB_DATA_REQUESTED,
        actor: "system",
        reason: "Northstar checked for new jobs",
        payload: { endpoint: input.endpoint },
        idempotencyKey: `${JOB_DATA_REQUESTED}:${randomUUID()}`,
        at: input.now ?? new Date(),
      });
    }),
  );
}

// How many requests went out since the start of today and of this month, both UTC (the
// provider's quota resets monthly; the daily cap is Paul's own pacing).
export async function countJobDataRequests(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  now: Date = new Date(),
): Promise<{ today: number; month: number }> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const since = async (from: Date) => {
    const [row] = await db
      .select({ n: count() })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          eq(domainEvent.type, JOB_DATA_REQUESTED),
          eq(domainEvent.actor, "system"),
          gte(domainEvent.occurredAt, from),
        ),
      );
    return row?.n ?? 0;
  };
  return { today: await since(day), month: await since(month) };
}
