import type { CandidateId } from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

const CHANGED = "profile.resume_mode_changed";

// The preference follows the candidate across uploads. Only a missing event defaults to tailoring.
async function latestMode(db: Pick<Db, "select">, candidateId: CandidateId) {
  const [event] = await db
    .select({ id: domainEvent.id, payload: domainEvent.payload })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.aggregate, `profile:${candidateId}`),
        eq(domainEvent.type, CHANGED),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  if (!event) return { id: "initial", originalOnly: false };
  const { originalOnly } = event.payload;
  if (typeof originalOnly !== "boolean") throw new Error("Invalid resume preference");
  return { id: event.id, originalOnly };
}

export async function readOriginalOnly(db: Db, candidateId: CandidateId): Promise<boolean> {
  return (await latestMode(db, candidateId)).originalOnly;
}

export async function setOriginalOnly(
  db: Db,
  candidateId: CandidateId,
  originalOnly: boolean,
): Promise<void> {
  return inSpan("profile.resume_mode", {}, (span) =>
    db.transaction(async (tx) => {
      // Serialize changes with each other and with resume uploads and removals.
      const [owner] = await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, candidateId))
        .for("no key update");
      if (!owner) throw new Error("Candidate not found");
      const previous = await latestMode(tx, candidateId);
      if (previous.originalOnly === originalOnly) return;
      await appendEvent(tx, span, {
        candidateId,
        aggregate: `profile:${candidateId}`,
        type: CHANGED,
        actor: "user",
        reason: originalOnly
          ? "Use the original resume for applications"
          : "Allow resume tailoring for applications",
        payload: { originalOnly },
        idempotencyKey: `resume-mode:${previous.id}`,
        at: new Date(),
      });
    }),
  );
}
