import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

// "Use my plain email on applications" (NS-479): whether application forms get Paul's stored
// address as it is, instead of tagged with the application's own `+ns-` tag (VER-007). No table
// and no migration: the choice is the newest `profile.plain_email_set` event Paul wrote on his
// candidate, `{ on }` only. No event, or one this file didn't write, reads as off: today's
// behaviour.
export const PLAIN_EMAIL_SET = "profile.plain_email_set";

export async function readPlainEmail(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<boolean> {
  const [row] = await db
    .select({ payload: domainEvent.payload })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, PLAIN_EMAIL_SET),
        // Only Paul's own choice on his candidate: the log is shared, so another writer reusing
        // the type can never turn the tag off for him.
        eq(domainEvent.actor, "user"),
        eq(domainEvent.aggregate, `candidate:${candidateId}`),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  const on = (row?.payload as { on?: unknown } | undefined)?.on;
  // A malformed payload reads as off, never as a guess.
  return on === true;
}

// Stores Paul's choice. The same choice as the current one stores nothing.
export async function setPlainEmail(
  db: Db,
  input: { candidateId: CandidateId; on: boolean; now?: Date },
): Promise<{ saved: boolean }> {
  return inSpan("profile.plain_email_set", {}, (span) =>
    db.transaction(async (tx) => {
      // The candidate's row lock first, so two saves at once read one after the other and the
      // same choice twice still stores one event.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      if ((await readPlainEmail(tx, input.candidateId)) === input.on) return { saved: false };
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `candidate:${input.candidateId}`,
        type: PLAIN_EMAIL_SET,
        actor: "user",
        // Fixed words only: never the address.
        reason: input.on
          ? "You chose to use your plain email on applications"
          : "You chose to use a tagged email on applications",
        payload: { on: input.on },
        // One event per change: switching back and forth records each change.
        idempotencyKey: `${PLAIN_EMAIL_SET}:${randomUUID()}`,
        at: input.now ?? new Date(),
      });
      return { saved: true };
    }),
  );
}
