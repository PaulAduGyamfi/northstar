import type { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";

// The one-click fill's own events (NS-522, ADR-0080): ids, codes and counts only, never an
// address, host, path or value. Each has a fixed-word `reason`, its feed line.
// - `extension.fill_armed`: Paul armed one application for the extension (by `user`).
// - `extension.arm_reused`: an armed application was asked for again after it was filled, which
//   may mean someone else used the arm first (by `system`).
// - `extension.match_throttled`: the match endpoint locked itself after too many misses, so
//   probing Paul didn't do shows in the feed (by `system`, one per lockout).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// An arm's key: 16 lowercase hex characters (the first of its id's SHA-256, from apps/api).
const ARM_KEY = /^[0-9a-f]{16}$/;

export type ExtensionFillEvent =
  | { type: "extension.fill_armed"; applicationId: string; armKey: string }
  | { type: "extension.arm_reused"; applicationId: string; armKey: string }
  | { type: "extension.match_throttled"; lockoutKey: string; misses: number };

const REASONS: Record<ExtensionFillEvent["type"], string> = {
  "extension.fill_armed": "You got an application ready for the extension to fill",
  "extension.arm_reused":
    "The extension asked again for an application it had already filled. Check it was you.",
  "extension.match_throttled":
    "The extension asked for applications too many times, so Northstar stopped answering for 10 minutes",
};

export async function recordExtensionFillEvent(
  db: Db,
  candidateId: CandidateId,
  event: ExtensionFillEvent,
): Promise<{ ok: true } | { ok: false; error: { kind: "NotFound" | "InvalidInput" } }> {
  if (event.type === "extension.match_throttled") {
    if (!ARM_KEY.test(event.lockoutKey) || !Number.isInteger(event.misses) || event.misses < 0) {
      return { ok: false, error: { kind: "InvalidInput" } };
    }
  } else if (!UUID.test(event.applicationId) || !ARM_KEY.test(event.armKey)) {
    return { ok: false, error: { kind: "InvalidInput" } };
  }
  return inSpan("db.extension.fill_event", { "northstar.extension.event": event.type }, (span) =>
    db.transaction(async (tx) => {
      let aggregate = `candidate:${candidateId}`;
      let key: string;
      let payload: Record<string, unknown>;
      if (event.type === "extension.match_throttled") {
        key = `candidate:${candidateId}:extension_match_throttled:${event.lockoutKey}`;
        payload = { misses: event.misses };
      } else {
        // The candidate's own application only, so the event can't name another's.
        const [owned] = await tx
          .select({ id: application.id })
          .from(application)
          .where(
            and(eq(application.id, event.applicationId), eq(application.candidateId, candidateId)),
          );
        if (!owned) return { ok: false, error: { kind: "NotFound" } } as const;
        aggregate = `application:${event.applicationId}`;
        const what = event.type === "extension.fill_armed" ? "fill_armed" : "arm_reused";
        key = `application:${event.applicationId}:${what}:${event.armKey}`;
        payload = { applicationId: event.applicationId };
      }
      // A repeat of the same event stores nothing.
      const [seen] = await tx
        .select({ id: domainEvent.id })
        .from(domainEvent)
        .where(and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.idempotencyKey, key)));
      if (seen) return { ok: true } as const;
      await appendEvent(tx, span, {
        candidateId,
        aggregate,
        type: event.type,
        actor: event.type === "extension.fill_armed" ? "user" : "system",
        reason: REASONS[event.type],
        payload,
        idempotencyKey: key,
        at: new Date(),
      });
      return { ok: true } as const;
    }),
  );
}
