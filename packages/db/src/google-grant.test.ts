import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { googleGrant, googleGrantEvent } from "./google-grant-schema.js";
import {
  deleteGoogleGrant,
  markGoogleGrantBroken,
  readGoogleGrantStatus,
  readSealedGoogleGrant,
  saveGoogleGrant,
} from "./google-grant-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";
import type { SealedSecret } from "./vault-write.js";

// The stored read-only Google grant (NS-320, ADR-0040): one sealed row per candidate, deleted on
// Disconnect, with an append-only history. The bytes here are made up; nothing is real.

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
  (await db.select({ kind: googleGrantEvent.kind }).from(googleGrantEvent)).map((e) => e.kind);

// Stores a grant and gives its id; a refusal fails the test.
async function save(fill = 1): Promise<string> {
  const r = await saveGoogleGrant(db, {
    candidateId,
    grantId: randomUUID(),
    sealed: sealed(fill),
    now: NOW,
  });
  if (!r.saved) throw new Error(r.reason);
  return r.grantId;
}
const disconnect = (grantId: string, revoked = true) =>
  deleteGoogleGrant(db, { candidateId, grantId, revoked, now: NOW });

describe("saveGoogleGrant (NS-320)", () => {
  it("stores one sealed grant and says it is connected, with one feed event", async () => {
    const grantId = await save();
    expect([await readGoogleGrantStatus(db, candidateId), await events()]).toEqual([
      { connected: true, grantId, connectedAt: NOW, broken: false },
      ["google.connected"],
    ]);
  });

  it("refuses a second grant while one is stored, so none is dropped unrevoked", async () => {
    const first = await save(1);
    const second = await saveGoogleGrant(db, {
      candidateId,
      grantId: randomUUID(),
      sealed: sealed(2),
      now: NOW,
    });
    const rows = await db.select({ id: googleGrant.id }).from(googleGrant);
    expect([second, rows.map((r) => r.id)]).toEqual([
      { saved: false, reason: "already_connected" },
      [first],
    ]);
  });

  it("stores a new grant once the old one is disconnected", async () => {
    const first = await save(1);
    await disconnect(first);
    const second = await save(2);
    expect([(await readGoogleGrantStatus(db, candidateId)).connected, await kinds()]).toEqual([
      true,
      ["connected", "disconnected", "connected"],
    ]);
    expect(second).not.toBe(first);
  });

  it("refuses sealed bytes of the wrong size", async () => {
    const bad = { ...sealed(), iv: bytes(11, 1) };
    expect(
      await sqlState(
        saveGoogleGrant(db, { candidateId, grantId: randomUUID(), sealed: bad, now: NOW }),
      ),
    ).toBe("23514");
  });
});

describe("deleteGoogleGrant (NS-320)", () => {
  it("deletes the sealed copy and keeps its history", async () => {
    const grantId = await save();
    const r = await disconnect(grantId);
    expect([
      r.deleted,
      (await db.select().from(googleGrant)).length,
      await readGoogleGrantStatus(db, candidateId),
      await kinds(),
    ]).toEqual([true, 0, { connected: false }, ["connected", "disconnected"]]);
  });

  it("still deletes when Google didn't confirm, and says so", async () => {
    await disconnect(await save(), false);
    expect([(await db.select().from(googleGrant)).length, await events()]).toEqual([
      0,
      ["google.connected", "google.disconnected", "google.revoke_failed"],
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
      (await readGoogleGrantStatus(db, candidateId)).connected,
    ]).toEqual([{ deleted: false }, true]);
    expect((await readSealedGoogleGrant(db, candidateId))?.grantId).toBe(fresh);
  });
});

describe("markGoogleGrantBroken (NS-320)", () => {
  it("stops the sealed grant being read, once", async () => {
    const grantId = await save();
    const first = await markGoogleGrantBroken(db, { candidateId, grantId, now: NOW });
    const second = await markGoogleGrantBroken(db, { candidateId, grantId, now: NOW });
    expect([
      first,
      second,
      await readSealedGoogleGrant(db, candidateId),
      (await readGoogleGrantStatus(db, candidateId)).connected,
      (await readSealedGoogleGrant(db, candidateId, { includeBroken: true }))?.grantId,
    ]).toEqual([{ marked: true }, { marked: false }, null, true, grantId]);
  });

  it("is cleared by disconnecting and connecting again", async () => {
    const old = await save(1);
    await markGoogleGrantBroken(db, { candidateId, grantId: old, now: NOW });
    await disconnect(old);
    const again = await save(2);
    expect((await readSealedGoogleGrant(db, candidateId))?.grantId).toBe(again);
  });

  it("doesn't mark a grant that is gone", async () => {
    const old = await save(1);
    await disconnect(old);
    await save(2);
    expect(await markGoogleGrantBroken(db, { candidateId, grantId: old, now: NOW })).toEqual({
      marked: false,
    });
  });
});

describe("google_grant's own guard (NS-320)", () => {
  it("refuses any update, so sealed bytes are never swapped in place", async () => {
    await save();
    expect(
      await sqlState(
        db
          .update(googleGrant)
          .set({ masterKeyId: "b".repeat(64) })
          .where(eq(googleGrant.candidateId, candidateId)),
      ),
    ).toBe("23001");
  });

  it("allows deleting a row, which Disconnect needs", async () => {
    await save();
    await db.delete(googleGrant).where(eq(googleGrant.candidateId, candidateId));
    expect((await db.select().from(googleGrant)).length).toBe(0);
  });
});

describe("google_grant_event (NS-320)", () => {
  it("is append-only", async () => {
    await save();
    expect(
      await sqlState(
        db
          .update(googleGrantEvent)
          .set({ kind: "broken" })
          .where(eq(googleGrantEvent.candidateId, candidateId)),
      ),
    ).toBe("23001");
  });
});

describe("the google_reads kill switch (NS-320)", () => {
  it("can be stored", async () => {
    const r = await setKillSwitch(db, {
      candidateId,
      subsystem: "google_reads",
      enabled: false,
      actor: "user",
      reason: "paused",
    });
    expect(r.ok).toBe(true);
  });
});
