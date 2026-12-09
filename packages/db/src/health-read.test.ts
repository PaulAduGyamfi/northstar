import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { markGoogleGrantBroken, saveGoogleGrant } from "./google-grant-write.js";
import { readSystemHealth } from "./health-read.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The Gmail and Calendar sign-in on Status (NS-360 slice 1), on PGlite with synthetic rows only.
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
const NOW = new Date("2026-12-09T12:00:00Z");

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

const bytes = (n: number) => new Uint8Array(n).fill(1);
async function connect(): Promise<string> {
  const grantId = randomUUID();
  await saveGoogleGrant(db, {
    candidateId,
    grantId,
    now: NOW,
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
  return grantId;
}

const googlePart = async () =>
  (await readSystemHealth(db, candidateId)).subsystems
    .filter((s) => s.subsystem === "google:grant")
    .map((s) => [s.kind, s.health]);

describe("readSystemHealth with the Gmail and Calendar sign-in", () => {
  it("shows no part for a sign-in never connected", async () => {
    expect(await googlePart()).toEqual([]);
  });

  it("shows a connected sign-in as healthy", async () => {
    await connect();
    expect(await googlePart()).toEqual([["connection", "healthy"]]);
  });

  it("shows a broken sign-in as down", async () => {
    const grantId = await connect();
    await markGoogleGrantBroken(db, { candidateId, grantId, now: NOW });
    expect(await googlePart()).toEqual([["connection", "down"]]);
  });
});
