import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { PREFERENCE_DEFAULTS, savePreferences } from "./fit-write.js";
import { markGoogleGrantBroken, saveGoogleGrant } from "./google-grant-write.js";
import { readSystemHealth } from "./health-read.js";
import { writeProfileImport } from "./profile-write.js";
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

// Scoring's inputs on Status (NS-379): a part per missing input, none once both are stored.
const scoringParts = async () =>
  (await readSystemHealth(db, candidateId)).subsystems
    .filter((s) => s.subsystem.startsWith("scoring:"))
    .map((s) => [s.subsystem, s.kind, s.health]);

const importResume = () =>
  writeProfileImport(db, {
    candidateId,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
  });
const savePrefs = () => savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: NOW });

describe("readSystemHealth with scoring's inputs", () => {
  it("names both inputs while neither a resume nor job preferences are stored", async () => {
    expect(await scoringParts()).toEqual([
      ["scoring:preferences", "setup", "degraded"],
      ["scoring:resume", "setup", "degraded"],
    ]);
  });

  it("names only the job preferences once a resume is imported", async () => {
    await importResume();
    expect(await scoringParts()).toEqual([["scoring:preferences", "setup", "degraded"]]);
  });

  it("names only the resume once job preferences are saved", async () => {
    await savePrefs();
    expect(await scoringParts()).toEqual([["scoring:resume", "setup", "degraded"]]);
  });

  it("shows nothing about scoring once both are stored", async () => {
    await importResume();
    await savePrefs();
    expect(await scoringParts()).toEqual([]);
  });
});
