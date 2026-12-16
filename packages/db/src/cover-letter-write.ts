import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "./db.js";
import { storeFileIn } from "./file-write.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

// Paul's own cover letter (NS-390 slice 2a): a PDF he uploads in Settings, for a form that
// requires a cover letter. No table of its own: the bytes go in stored_file (PDF only, the
// database checks the hash is the bytes' own), and which letter is current is the newest of two
// events on the candidate, `profile.cover_letter_set` (its SHA-256 and size) or
// `profile.cover_letter_removed`. The letter is Paul's data: never its bytes or text in an event,
// span or error, and no file name is kept.
export const COVER_LETTER_SET = "profile.cover_letter_set";
export const COVER_LETTER_REMOVED = "profile.cover_letter_removed";

const SHA256 = /^[0-9a-f]{64}$/;

export type CurrentCoverLetter = { sha256: string; byteSize: number; setAt: Date };

// The current letter, or null when Paul never set one or removed the last one.
export async function readCoverLetter(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<CurrentCoverLetter | null> {
  const [row] = await db
    .select({ type: domainEvent.type, payload: domainEvent.payload, at: domainEvent.occurredAt })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        inArray(domainEvent.type, [COVER_LETTER_SET, COVER_LETTER_REMOVED]),
        // Only what this file writes: Paul's own act, on his candidate. The log is shared, so a
        // future writer reusing the type with another actor or aggregate never picks the letter
        // sent under his name.
        eq(domainEvent.actor, "user"),
        eq(domainEvent.aggregate, `candidate:${candidateId}`),
      ),
    )
    .orderBy(desc(domainEvent.position))
    .limit(1);
  if (!row || row.type !== COVER_LETTER_SET) return null;
  const p = (row.payload ?? {}) as { sha256?: unknown; byteSize?: unknown };
  // Only what this file wrote: a malformed payload reads as no letter, never as a guess.
  if (typeof p.sha256 !== "string" || !SHA256.test(p.sha256)) return null;
  if (typeof p.byteSize !== "number" || !Number.isInteger(p.byteSize)) return null;
  return { sha256: p.sha256, byteSize: p.byteSize, setAt: row.at };
}

// Stores the PDF and makes it the current letter, in one transaction. The same letter as the
// current one stores nothing new. The caller has checked it is a PDF; the database checks its
// size and type again.
export async function setCoverLetter(
  db: Db,
  input: { candidateId: CandidateId; bytes: Uint8Array; now?: Date },
): Promise<{ saved: boolean; sha256: string }> {
  try {
    return await inSpan("profile.cover_letter_set", {}, (span) =>
      db.transaction(async (tx) => {
        const file = await storeFileIn(tx, {
          candidateId: input.candidateId,
          bytes: input.bytes,
          contentType: "application/pdf",
        });
        // No lock: two identical saves at once may both record the letter, which names the same
        // hash either way, so the newest is still the right one.
        const current = await readCoverLetter(tx, input.candidateId);
        if (current?.sha256 === file.sha256) return { saved: false, sha256: file.sha256 };
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `candidate:${input.candidateId}`,
          type: COVER_LETTER_SET,
          actor: "user",
          // Fixed words only: never the letter's text or file name.
          reason: "You added your cover letter",
          payload: { sha256: file.sha256, byteSize: file.byteSize },
          // One event per save: setting the same letter again after removing it records again.
          idempotencyKey: `${COVER_LETTER_SET}:${randomUUID()}`,
          at: input.now ?? new Date(),
        });
        return { saved: true, sha256: file.sha256 };
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message can quote the bytes.
    throw new Error("profile.cover_letter_set failed");
  }
}

// Stops using Paul's letter. Nothing to remove stores nothing. The file stays in stored_file
// (append-only), so a package already filed with it still reads the same bytes.
export async function removeCoverLetter(
  db: Db,
  input: { candidateId: CandidateId; now?: Date },
): Promise<{ removed: boolean }> {
  return inSpan("profile.cover_letter_removed", {}, (span) =>
    db.transaction(async (tx) => {
      const current = await readCoverLetter(tx, input.candidateId);
      if (current === null) return { removed: false };
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `candidate:${input.candidateId}`,
        type: COVER_LETTER_REMOVED,
        actor: "user",
        reason: "You removed your cover letter",
        payload: { sha256: current.sha256 },
        idempotencyKey: `${COVER_LETTER_REMOVED}:${randomUUID()}`,
        at: input.now ?? new Date(),
      });
      return { removed: true };
    }),
  );
}

const DISMISS = "profile.cover_letter_offer_dismissed";
export async function offerCoverLetter(db: Db, candidateId: CandidateId) {
  const [ended] = await db
    .select({ type: domainEvent.type })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.actor, "user"),
        eq(domainEvent.aggregate, `candidate:${candidateId}`),
        inArray(domainEvent.type, [COVER_LETTER_SET, DISMISS]),
      ),
    )
    .limit(1);
  if (ended) return false;
  const drafts = await db
    .selectDistinct({ application: domainEvent.aggregate })
    .from(domainEvent)
    .where(
      and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "cover_letter.drafted")),
    )
    .limit(2);
  return drafts.length === 2;
}

export async function dismissCoverLetterOffer(db: Db, candidateId: CandidateId) {
  await inSpan(DISMISS, {}, (span) =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, candidateId))
        .for("update");
      if (await offerCoverLetter(tx, candidateId))
        await appendEvent(tx, span, {
          candidateId,
          aggregate: `candidate:${candidateId}`,
          type: DISMISS,
          actor: "user",
          reason: "You dismissed the cover letter offer",
          payload: {},
          idempotencyKey: `${DISMISS}:${candidateId}`,
          at: new Date(),
        });
    }),
  );
}
