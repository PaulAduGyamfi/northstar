import type { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import {
  GOOGLE_WRITE_SCOPES,
  type GoogleWriteGrantEventKind,
  googleWriteGrant,
  googleWriteGrantEvent,
} from "./google-write-grant-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate } from "./schema.js";
import type { SealedSecret } from "./vault-write.js";

// The one write path for the stored Google write grant (NS-415, ADR-0052), a copy of the read
// grant's (google-grant-write.ts) over its own tables. The sealed bytes never leave this file
// except through `readSealedGoogleWriteGrant`, whose result only packages/gateways' write-access
// module opens. Events and spans carry the grant's row id and a kind, never bytes.

export { GOOGLE_WRITE_SCOPES };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// What the app may know about the grant: whether there is one, when, and whether Google refused
// it since. Never the sealed bytes.
export type GoogleWriteGrantStatus =
  | { connected: false }
  | { connected: true; grantId: string; connectedAt: Date; broken: boolean };

export type SealedGoogleWriteGrant = SealedSecret & { grantId: string };

// The feed's words for each change: fixed, with no names (ADR-0052).
const FEED: Record<
  GoogleWriteGrantEventKind,
  { type: string; reason: string; actor: "user" | "system" }
> = {
  connected: {
    type: "google.write_connected",
    reason: "You let Northstar put approved drafts and prep blocks in Gmail and Calendar",
    actor: "user",
  },
  disconnected: {
    type: "google.write_disconnected",
    reason: "You stopped Northstar putting drafts and prep blocks in Gmail and Calendar",
    actor: "user",
  },
  revoke_failed: {
    type: "google.write_revoke_failed",
    reason: "Google didn't confirm the disconnect: remove Northstar in your Google account",
    actor: "system",
  },
  broken: {
    type: "google.write_grant_broken",
    reason: "Google stopped letting Northstar put drafts and prep blocks in place: connect again",
    actor: "system",
  },
};

async function record(
  tx: Tx,
  span: Parameters<Parameters<typeof inSpan>[2]>[0],
  candidateId: CandidateId,
  grantId: string,
  kind: GoogleWriteGrantEventKind,
  at: Date,
): Promise<void> {
  const [row] = await tx
    .insert(googleWriteGrantEvent)
    .values({ candidateId, grantId, kind, at })
    .returning({ id: googleWriteGrantEvent.id });
  if (!row) throw new Error("google_write_grant_event insert returned no row");
  const feed = FEED[kind];
  await appendEvent(tx, span, {
    candidateId,
    aggregate: `google_write_grant:${grantId}`,
    type: feed.type,
    actor: feed.actor,
    reason: feed.reason,
    payload: { grantId },
    idempotencyKey: `google_write_grant_event:${row.id}`,
    at,
  });
}

// Stores a newly sealed grant. Refused while the candidate still has one: a reconnect must first
// revoke and delete it (the write grant's revoke step in packages/gateways), so a live refresh token
// is never dropped here without being revoked at Google (ADR-0052 item 6).
// `grantId` is the id the grant was sealed for (packages/gateways binds the seal to it), made by
// the caller; the row is stored under it.
export async function saveGoogleWriteGrant(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; sealed: SealedSecret; now: Date },
): Promise<{ saved: true; grantId: string } | { saved: false; reason: "already_connected" }> {
  return inSpan("google.write_grant_save", {}, (span) =>
    db.transaction(async (tx) => {
      // One writer at a time per candidate: connect and disconnect can't interleave.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const [earlier] = await tx
        .select({ id: googleWriteGrant.id })
        .from(googleWriteGrant)
        .where(eq(googleWriteGrant.candidateId, input.candidateId));
      if (earlier) return { saved: false as const, reason: "already_connected" as const };
      const s = input.sealed;
      const [row] = await tx
        .insert(googleWriteGrant)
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
        .returning({ id: googleWriteGrant.id });
      if (!row) throw new Error("google_write_grant insert returned no row");
      await record(tx, span, input.candidateId, row.id, "connected", input.now);
      span.setAttribute("google.grant_id", row.id);
      return { saved: true as const, grantId: row.id };
    }),
  );
}

// Deletes one sealed copy (Disconnect): only the grant named, so a grant saved by a reconnect in
// the meantime is never deleted unrevoked. `revoked` says whether Google confirmed the revoke;
// when it didn't, `revoke_failed` is written too, so the page can tell Paul to remove it himself.
export async function deleteGoogleWriteGrant(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; revoked: boolean; now: Date },
): Promise<{ deleted: boolean }> {
  return inSpan("google.write_grant_delete", { "google.revoked": input.revoked }, (span) =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const gone = await tx
        .delete(googleWriteGrant)
        .where(
          and(
            eq(googleWriteGrant.candidateId, input.candidateId),
            eq(googleWriteGrant.id, input.grantId),
          ),
        )
        .returning({ id: googleWriteGrant.id });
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

// Google refused the grant (`invalid_grant`), or it holds other scopes: writes stop until Paul connects again. Only the
// candidate's current grant can be marked, once.
export async function markGoogleWriteGrantBroken(
  db: Db,
  input: { candidateId: CandidateId; grantId: string; now: Date },
): Promise<{ marked: boolean }> {
  return inSpan("google.write_grant_broken", { "google.grant_id": input.grantId }, (span) =>
    db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: googleWriteGrant.id })
        .from(googleWriteGrant)
        .where(
          and(
            eq(googleWriteGrant.candidateId, input.candidateId),
            eq(googleWriteGrant.id, input.grantId),
          ),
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
    .select({ id: googleWriteGrantEvent.id })
    .from(googleWriteGrantEvent)
    .where(
      and(
        eq(googleWriteGrantEvent.candidateId, candidateId),
        eq(googleWriteGrantEvent.grantId, grantId),
        eq(googleWriteGrantEvent.kind, "broken"),
      ),
    )
    .limit(1);
  return hit !== undefined;
}

export async function readGoogleWriteGrantStatus(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
): Promise<GoogleWriteGrantStatus> {
  const [row] = await db
    .select({ id: googleWriteGrant.id, connectedAt: googleWriteGrant.connectedAt })
    .from(googleWriteGrant)
    .where(eq(googleWriteGrant.candidateId, candidateId));
  if (!row) return { connected: false };
  return {
    connected: true,
    grantId: row.id,
    connectedAt: row.connectedAt,
    broken: await isBroken(db, candidateId, row.id),
  };
}

// The sealed grant, for packages/gateways' opening module only. Null when there is none or it is
// broken, so nothing writes with a grant Google refused. Disconnect passes `includeBroken`, so a
// broken grant is still revoked at Google before it is deleted.
export async function readSealedGoogleWriteGrant(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  opts: { includeBroken?: boolean } = {},
): Promise<SealedGoogleWriteGrant | null> {
  const [row] = await db
    .select()
    .from(googleWriteGrant)
    .where(eq(googleWriteGrant.candidateId, candidateId));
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
