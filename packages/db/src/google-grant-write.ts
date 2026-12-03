import type { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import {
  GOOGLE_READ_SCOPES,
  type GoogleGrantEventKind,
  googleGrant,
  googleGrantEvent,
} from "./google-grant-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate } from "./schema.js";
import type { SealedSecret } from "./vault-write.js";

// The one write path for the stored read-only Google grant (NS-320, ADR-0040). The sealed bytes
// never leave this file except through `readSealedGoogleGrant`, whose result only packages/gateways'
// opening module opens (the API and the worker bind it as a port into that module, ciphertext only). Events and spans carry the grant's row id and a kind, never bytes.

export { GOOGLE_READ_SCOPES };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// What the app may know about the grant: whether there is one, when, and whether Google refused
// it since. Never the sealed bytes.
export type GoogleGrantStatus =
  | { connected: false }
  | { connected: true; grantId: string; connectedAt: Date; broken: boolean };

export type SealedGoogleGrant = SealedSecret & { grantId: string };

// The feed's words for each change: fixed, with no names (ADR-0040).
const FEED: Record<
  GoogleGrantEventKind,
  { type: string; reason: string; actor: "user" | "system" }
> = {
  connected: {
    type: "google.connected",
    reason: "You connected Gmail and Calendar, so Northstar can read them on its own",
    actor: "user",
  },
  disconnected: {
    type: "google.disconnected",
    reason: "You disconnected Gmail and Calendar",
    actor: "user",
  },
  revoke_failed: {
    type: "google.revoke_failed",
    reason: "Google didn't confirm the disconnect: remove Northstar in your Google account",
    actor: "system",
  },
  broken: {
    type: "google.grant_broken",
    reason: "Google stopped letting Northstar read Gmail and Calendar: connect them again",
    actor: "system",
  },
};

async function record(
  tx: Tx,
  span: Parameters<Parameters<typeof inSpan>[2]>[0],
  candidateId: CandidateId,
  grantId: string,
  kind: GoogleGrantEventKind,
  at: Date,
): Promise<void> {
  const [row] = await tx
    .insert(googleGrantEvent)
    .values({ candidateId, grantId, kind, at })
    .returning({ id: googleGrantEvent.id });
  if (!row) throw new Error("google_grant_event insert returned no row");
  const feed = FEED[kind];
  await appendEvent(tx, span, {
    candidateId,
    aggregate: `google_grant:${grantId}`,
    type: feed.type,
    actor: feed.actor,
    reason: feed.reason,
    payload: { grantId },
    idempotencyKey: `google_grant_event:${row.id}`,
    at,
  });
}

// Stores a newly sealed grant. Refused while the candidate still has one: a reconnect must first
// revoke and delete it (`revokeGoogleGrant` in packages/gateways), so a live refresh token is
// never dropped here without being revoked at Google (ADR-0040 item 4).
// `grantId` is the id the grant was sealed for (packages/gateways binds the seal to it), made by
// the caller; the row is stored under it.
export async function saveGoogleGrant(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; sealed: SealedSecret; now: Date },
): Promise<{ saved: true; grantId: string } | { saved: false; reason: "already_connected" }> {
  return inSpan("google.grant_save", {}, (span) =>
    db.transaction(async (tx) => {
      // One writer at a time per candidate: connect and disconnect can't interleave.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const [earlier] = await tx
        .select({ id: googleGrant.id })
        .from(googleGrant)
        .where(eq(googleGrant.candidateId, input.candidateId));
      if (earlier) return { saved: false as const, reason: "already_connected" as const };
      const s = input.sealed;
      const [row] = await tx
        .insert(googleGrant)
        .values({
          id: input.grantId,
          candidateId: input.candidateId,
          masterKeyId: s.masterKeyId,
          wrappedKeyIv: s.wrappedKeyIv,
          wrappedKey: s.wrappedKey,
          wrappedKeyTag: s.wrappedKeyTag,
          iv: s.iv,
          ciphertext: s.ciphertext,
          tag: s.tag,
          connectedAt: input.now,
        })
        .returning({ id: googleGrant.id });
      if (!row) throw new Error("google_grant insert returned no row");
      await record(tx, span, input.candidateId, row.id, "connected", input.now);
      span.setAttribute("google.grant_id", row.id);
      return { saved: true as const, grantId: row.id };
    }),
  );
}

// Deletes one sealed copy (Disconnect): only the grant named, so a grant saved by a reconnect in
// the meantime is never deleted unrevoked. `revoked` says whether Google confirmed the revoke;
// when it didn't, `revoke_failed` is written too, so the page can tell Paul to remove it himself.
export async function deleteGoogleGrant(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; revoked: boolean; now: Date },
): Promise<{ deleted: boolean }> {
  return inSpan("google.grant_delete", { "google.revoked": input.revoked }, (span) =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const gone = await tx
        .delete(googleGrant)
        .where(
          and(eq(googleGrant.candidateId, input.candidateId), eq(googleGrant.id, input.grantId)),
        )
        .returning({ id: googleGrant.id });
      for (const g of gone) {
        await record(tx, span, input.candidateId, g.id, "disconnected", input.now);
        if (!input.revoked) {
          await record(tx, span, input.candidateId, g.id, "revoke_failed", input.now);
        }
      }
      return { deleted: gone.length > 0 };
    }),
  );
}

// Google refused the grant (`invalid_grant`): reads stop until Paul connects again. Only the
// candidate's current grant can be marked, once.
export async function markGoogleGrantBroken(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; now: Date },
): Promise<{ marked: boolean }> {
  return inSpan("google.grant_broken", { "google.grant_id": input.grantId }, (span) =>
    db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: googleGrant.id })
        .from(googleGrant)
        .where(
          and(eq(googleGrant.candidateId, input.candidateId), eq(googleGrant.id, input.grantId)),
        )
        .for("update");
      if (!current || (await isBroken(tx, input.candidateId, current.id))) return { marked: false };
      await record(tx, span, input.candidateId, current.id, "broken", input.now);
      return { marked: true };
    }),
  );
}

// Broken once Google refused it. A grant never mends: connecting again makes a new grant.
async function isBroken(tx: Pick<Db, "select">, candidateId: CandidateId, grantId: string) {
  const [hit] = await tx
    .select({ id: googleGrantEvent.id })
    .from(googleGrantEvent)
    .where(
      and(
        eq(googleGrantEvent.candidateId, candidateId),
        eq(googleGrantEvent.grantId, grantId),
        eq(googleGrantEvent.kind, "broken"),
      ),
    )
    .limit(1);
  return hit !== undefined;
}

export async function readGoogleGrantStatus(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<GoogleGrantStatus> {
  const [row] = await db
    .select({ id: googleGrant.id, connectedAt: googleGrant.connectedAt })
    .from(googleGrant)
    .where(eq(googleGrant.candidateId, candidateId));
  if (!row) return { connected: false };
  return {
    connected: true,
    grantId: row.id,
    connectedAt: row.connectedAt,
    broken: await isBroken(db, candidateId, row.id),
  };
}

// The sealed grant, for packages/gateways' opening module only. Null when there is none or it is
// broken, so nothing reads with a grant Google refused. Disconnect passes `includeBroken`, so a
// broken grant is still revoked at Google before it is deleted.
export async function readSealedGoogleGrant(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  opts: { includeBroken?: boolean } = {},
): Promise<SealedGoogleGrant | null> {
  const [row] = await db.select().from(googleGrant).where(eq(googleGrant.candidateId, candidateId));
  if (!row) return null;
  if (!opts.includeBroken && (await isBroken(db, candidateId, row.id))) return null;
  return {
    grantId: row.id,
    masterKeyId: row.masterKeyId,
    wrappedKeyIv: row.wrappedKeyIv,
    wrappedKey: row.wrappedKey,
    wrappedKeyTag: row.wrappedKeyTag,
    iv: row.iv,
    ciphertext: row.ciphertext,
    tag: row.tag,
  };
}
