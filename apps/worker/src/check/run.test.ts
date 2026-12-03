import { randomUUID } from "node:crypto";
import {
  type Db,
  markGoogleGrantBroken,
  saveGoogleGrant,
  schema,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDatabaseFacts } from "./run.js";

// The setup check's database reads (NS-295) on PGlite with every migration applied: what it finds
// on an empty database and a set-up one, and that it writes nothing.

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

// Rows the check must never add: the candidate it could be tempted to create, and any event.
async function counts(): Promise<[number, number]> {
  const candidates = await db.select({ id: schema.candidate.id }).from(schema.candidate);
  const events = await db.select({ id: schema.domainEvent.id }).from(schema.domainEvent);
  return [candidates.length, events.length];
}

describe("readDatabaseFacts (NS-295)", () => {
  it("finds nothing set up on an empty database, and creates no candidate", async () => {
    const before = await counts();
    const facts = await readDatabaseFacts(db);
    expect([facts.reach, facts.reach === "ok" && facts.profile, await counts()]).toEqual([
      "ok",
      {
        resume: false,
        contact: false,
        settings: 0,
        preferences: false,
        watches: 0,
        google: "not_connected",
      },
      before,
    ]);
  });

  it("reads a set-up database's switches and counts without writing anything", async () => {
    const [c] = await db
      .insert(schema.candidate)
      .values({ displayName: "Test Candidate" })
      .returning();
    if (!c) throw new Error("no candidate");
    const candidateId = CandidateId.parse(c.id);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "Paused for a test",
    });
    const before = await counts();
    const facts = await readDatabaseFacts(db);
    expect([
      facts.reach === "ok" && facts.switched,
      facts.reach === "ok" && facts.migrations.applied === facts.migrations.expected,
      facts.reach === "ok" && facts.profile.google,
      await counts(),
    ]).toEqual([[{ subsystem: "auto_apply", on: false }], true, "not_connected", before]);
  });

  it("reads a connected Google sign-in, then a broken one, as fixed words (NS-320 slice 4)", async () => {
    const [c] = await db
      .insert(schema.candidate)
      .values({ displayName: "Test Candidate" })
      .returning();
    if (!c) throw new Error("no candidate");
    const candidateId = CandidateId.parse(c.id);
    const bytes = (n: number) => new Uint8Array(n).fill(1);
    const grantId = randomUUID();
    const now = new Date("2026-12-03T12:00:00Z");
    await saveGoogleGrant(db, {
      candidateId,
      grantId,
      now,
      sealed: {
        masterKeyId: "a".repeat(64),
        wrappedKeyIv: bytes(12),
        wrappedKey: bytes(32),
        wrappedKeyTag: bytes(16),
        iv: bytes(12),
        ciphertext: bytes(40),
        tag: bytes(16),
      },
    });
    const connected = await readDatabaseFacts(db);
    await markGoogleGrantBroken(db, { candidateId, grantId, now });
    const broken = await readDatabaseFacts(db);
    expect([
      connected.reach === "ok" && connected.profile.google,
      broken.reach === "ok" && broken.profile.google,
    ]).toEqual(["connected", "broken"]);
  });
});
