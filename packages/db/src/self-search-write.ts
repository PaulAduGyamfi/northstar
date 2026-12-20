import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { domainEvent } from "./schema.js";

// "Search yourself" (NS-561, VIS-005): when the candidate last searched for their own name. No
// table and no migration: each "I looked" is one `profile.self_search_checked` event by `user` on
// `candidate:<id>`, with an empty payload. Northstar never runs the search (ADR-0003, ADR-0077),
// and what the candidate found is never stored.
export const SELF_SEARCH_CHECKED = "profile.self_search_checked";

// The newest check's time, or null before the first.
export async function readLastSelfSearch(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: domainEvent.occurredAt })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, SELF_SEARCH_CHECKED),
        // Only the candidate's own presses on their own record: the log is shared.
        eq(domainEvent.actor, "user"),
        eq(domainEvent.aggregate, `candidate:${candidateId}`),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  return row?.at ?? null;
}

// Records one "I looked". Each press is its own check, so nothing is merged.
export async function recordSelfSearch(
  db: Db,
  input: { candidateId: CandidateId; now?: Date },
): Promise<void> {
  await inSpan(SELF_SEARCH_CHECKED, {}, (span) =>
    db.transaction(async (tx) => {
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `candidate:${input.candidateId}`,
        type: SELF_SEARCH_CHECKED,
        actor: "user",
        // Fixed words only: never the name searched for or what came up.
        reason: "You searched for yourself",
        payload: {},
        idempotencyKey: `${SELF_SEARCH_CHECKED}:${randomUUID()}`,
        at: input.now ?? new Date(),
      });
    }),
  );
}
