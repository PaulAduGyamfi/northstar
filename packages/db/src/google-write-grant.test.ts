import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readSealedGoogleGrant } from "./google-grant-write.js";
import { googleWriteGrant, googleWriteGrantEvent } from "./google-write-grant-schema.js";
import {
  deleteGoogleWriteGrant,
  markGoogleWriteGrantBroken,
  readGoogleWriteGrantStatus,
  readSealedGoogleWriteGrant,
  saveGoogleWriteGrant,
} from "./google-write-grant-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";
import type { SealedSecret } from "./vault-write.js";

// The stored Google write grant (NS-415, ADR-0051), apart from the read grant: one sealed row per
// candidate, deleted on Disconnect, with an append-only history. The bytes here are made up.

const NOW = new Date("2026-12-02T12:00:00Z");
const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
const sealed = (fill = 1): SealedSecret => ({
  masterKeyId: "a".repeat(64),
  wrappedKeyIv: bytes(12, fill),
  wrappedKey: bytes(32, fill),
  wrappedKeyTag: bytes(16, fill),
  iv: bytes(12, fill),
  ciphertext: bytes(40, fill),
  tag: bytes(16, fill),
});

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
});

afterEach(async () => {
  await close();
});

const events = async () =>
  (await db.select({ type: domainEvent.type }).from(domainEvent)).map((e) => e.type);
const kinds = async () =>
  (await db.select({ kind: googleWriteGrantEvent.kind }).from(googleWriteGrantEvent)).map(
    (e) => e.kind,
  );

// Stores a grant and gives its id; a refusal fails the test.
async function save(fill = 1): Promise<string> {
  const r = await saveGoogleWriteGrant(db, {
    candidateId,
    grantId: randomUUID(),
    sealed: sealed(fill),
    now: NOW,
  });
  if (!r.saved) throw new Error(r.reason);
  return r.grantId;
}
const disconnect = (grantId: string, revoked = true) =>
  deleteGoogleWriteGrant(db, { candidateId, grantId, revoked, now: NOW });

describe("saveGoogleWriteGrant (NS-415)", () => {
  it("stores one sealed grant and says it is connected, with one feed event", async () => {
    const grantId = await save();
    expect([await readGoogleWriteGrantStatus(db, candidateId), await events()]).toEqual([
      { connected: true, grantId, connectedAt: NOW, broken: false },
      ["google.write_connected"],
    ]);
  });

  it("refuses a second grant while one is stored, so none is dropped unrevoked", async () => {
    const first = await save(1);
    const second = await saveGoogleWriteGrant(db, {
      candidateId,
      grantId: randomUUID(),
      sealed: sealed(2),
      now: NOW,
    });
    const rows = await db.select({ id: googleWriteGrant.id }).from(googleWriteGrant);
    expect([second, rows.map((r) => r.id)]).toEqual([
      { saved: false, reason: "already_connected" },
      [first],
    ]);
  });

  it("stores a new grant once the old one is disconnected", async () => {
    const first = await save(1);
    await disconnect(first);
    const second = await save(2);
    expect([(await readGoogleWriteGrantStatus(db, candidateId)).connected, await kinds()]).toEqual([
      true,
      ["connected", "disconnected", "connected"],
    ]);
    expect(second).not.toBe(first);
  });

  it("refuses sealed bytes of the wrong size", async () => {
    const bad = { ...sealed(), iv: bytes(11, 1) };
    expect(
      await sqlState(
        saveGoogleWriteGrant(db, { candidateId, grantId: randomUUID(), sealed: bad, now: NOW }),
      ),
    ).toBe("23514");
  });
});

describe("deleteGoogleWriteGrant (NS-415)", () => {
  it("deletes the sealed copy and keeps its history", async () => {
    const grantId = await save();
    const r = await disconnect(grantId);
    expect([
      r.deleted,
      (await db.select().from(googleWriteGrant)).length,
      await readGoogleWriteGrantStatus(db, candidateId),
      await kinds(),
    ]).toEqual([true, 0, { connected: false }, ["connected", "disconnected"]]);
  });

  it("still deletes when Google didn't confirm, and says so", async () => {
    await disconnect(await save(), false);
    expect([(await db.select().from(googleWriteGrant)).length, await events()]).toEqual([
      0,
      ["google.write_connected", "google.write_disconnected", "google.write_revoke_failed"],
    ]);
  });

  it("does nothing when there is no grant", async () => {
    expect(await disconnect(randomUUID())).toEqual({ deleted: false });
  });

  it("never deletes a grant saved after the one it was asked to delete", async () => {
    const old = await save(1);
    await disconnect(old);
    const fresh = await save(2);
    expect([
      await disconnect(old),
      (await readGoogleWriteGrantStatus(db, candidateId)).connected,
    ]).toEqual([{ deleted: false }, true]);
    expect((await readSealedGoogleWriteGrant(db, candidateId))?.grantId).toBe(fresh);
  });
});

describe("markGoogleWriteGrantBroken (NS-415)", () => {
  it("stops the sealed grant being read, once", async () => {
    const grantId = await save();
    const first = await markGoogleWriteGrantBroken(db, { candidateId, grantId, now: NOW });
    const second = await markGoogleWriteGrantBroken(db, { candidateId, grantId, now: NOW });
    expect([
      first,
      second,
      await readSealedGoogleWriteGrant(db, candidateId),
      (await readGoogleWriteGrantStatus(db, candidateId)).connected,
      (await readSealedGoogleWriteGrant(db, candidateId, { includeBroken: true }))?.grantId,
    ]).toEqual([{ marked: true }, { marked: false }, null, true, grantId]);
  });

  it("is cleared by disconnecting and connecting again", async () => {
    const old = await save(1);
    await markGoogleWriteGrantBroken(db, { candidateId, grantId: old, now: NOW });
    await disconnect(old);
    const again = await save(2);
    expect((await readSealedGoogleWriteGrant(db, candidateId))?.grantId).toBe(again);
  });

  it("doesn't mark a grant that is gone", async () => {
    const old = await save(1);
    await disconnect(old);
    await save(2);
    expect(await markGoogleWriteGrantBroken(db, { candidateId, grantId: old, now: NOW })).toEqual({
      marked: false,
    });
  });
});

describe("google_write_grant's own guard (NS-415)", () => {
  it("refuses any update, so sealed bytes are never swapped in place", async () => {
    await save();
    expect(
      await sqlState(
        db
          .update(googleWriteGrant)
          .set({ masterKeyId: "b".repeat(64) })
          .where(eq(googleWriteGrant.candidateId, candidateId)),
      ),
    ).toBe("23001");
  });

  it("allows deleting a row, which Disconnect needs", async () => {
    await save();
    await db.delete(googleWriteGrant).where(eq(googleWriteGrant.candidateId, candidateId));
    expect((await db.select().from(googleWriteGrant)).length).toBe(0);
  });
});

describe("google_write_grant_event (NS-415)", () => {
  it("is append-only", async () => {
    await save();
    expect(
      await sqlState(
        db
          .update(googleWriteGrantEvent)
          .set({ kind: "broken" })
          .where(eq(googleWriteGrantEvent.candidateId, candidateId)),
      ),
    ).toBe("23001");
  });
});

describe("the writers' kill switches (NS-415)", () => {
  it("can store google_writes, gmail_drafts and calendar_writes, which the pattern once left out", async () => {
    const stored = [];
    for (const subsystem of ["google_writes", "gmail_drafts", "calendar_writes"]) {
      const r = await setKillSwitch(db, {
        candidateId,
        subsystem,
        enabled: false,
        actor: "user",
        reason: "paused",
      });
      stored.push(r.ok);
    }
    expect(stored).toEqual([true, true, true]);
  });
});

describe("the two grants (NS-415)", () => {
  it("are apart: a write grant is never read as the read grant", async () => {
    await save();
    expect(await readSealedGoogleGrant(db, candidateId)).toBe(null);
  });
});
