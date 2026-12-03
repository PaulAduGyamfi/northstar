import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { PREFERENCE_DEFAULTS, savePreferences } from "./fit-write.js";
import { markGoogleGrantBroken, saveGoogleGrant } from "./google-grant-write.js";
import { writeProfileImport } from "./profile-write.js";
import { subscribePush } from "./push-write.js";
import { candidate } from "./schema.js";
import { setProfileSetting } from "./settings-write.js";
import { readSetupFacts } from "./setup-read.js";
import { createTestDb } from "./test/pglite.js";
import { addWatch } from "./watch-write.js";
import { workerHeartbeat } from "./worker-health-schema.js";
import { recordWorkerHeartbeat } from "./worker-health-write.js";

// What's set up for the first-run checklist (NS-297) on PGlite. Synthetic data only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const NONE = {
  resume: false,
  contact: false,
  factualAnswers: false,
  preferences: false,
  watchedBoard: false,
  notifications: false,
  running: false,
  googleWorking: true,
};

async function newCandidate(): Promise<CandidateId> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  return CandidateId.parse(c.id);
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await newCandidate();
});

afterEach(() => close());

// Every step done, for one candidate.
async function setUpEverything(id: CandidateId): Promise<void> {
  await writeProfileImport(db, {
    candidateId: id,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
  });
  await setContact(db, {
    candidateId: id,
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  });
  await setProfileSetting(db, {
    candidateId: id,
    field: "work_authorization",
    qualifier: "United States",
    value: "yes",
  });
  await setProfileSetting(db, { candidateId: id, field: "needs_sponsorship", value: "no" });
  await savePreferences(db, {
    candidateId: id,
    values: { ...PREFERENCE_DEFAULTS, titles: ["Backend Engineer"] },
    now: new Date(),
  });
  await addWatch(db, {
    candidateId: id,
    now: new Date(),
    watch: {
      ats: "greenhouse",
      board: "example",
      url: "https://boards.greenhouse.io/example",
      tier: 2,
    },
  });
  await subscribePush(db, id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  });
  await recordWorkerHeartbeat(db, id, { queue: "pipeline", enabled: true, startedAt: new Date() });
}

describe("readSetupFacts (NS-297)", () => {
  it("says nothing is set up for a new candidate", async () => {
    expect(await readSetupFacts(db, candidateId)).toEqual(NONE);
  });

  it("says every step is done once each record exists", async () => {
    await setUpEverything(candidateId);
    expect(await readSetupFacts(db, candidateId)).toEqual({
      resume: true,
      contact: true,
      factualAnswers: true,
      preferences: true,
      watchedBoard: true,
      notifications: true,
      running: true,
      googleWorking: true,
    });
  });

  it("counts the factual answers only once both answers forms need are given", async () => {
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
    const one = (await readSetupFacts(db, candidateId)).factualAnswers;
    await setProfileSetting(db, {
      candidateId,
      field: "work_authorization",
      qualifier: "United States",
      value: "yes",
    });
    const both = (await readSetupFacts(db, candidateId)).factualAnswers;
    expect([one, both]).toEqual([false, true]);
  });

  it("doesn't count search preferences that name no job title", async () => {
    await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: new Date() });
    expect((await readSetupFacts(db, candidateId)).preferences).toBe(false);
  });

  it("says Northstar is paused when its last beat is over three minutes old", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "pipeline",
      enabled: true,
      startedAt: new Date(),
    });
    await db
      .update(workerHeartbeat)
      .set({ lastSeenAt: sql`now() - make_interval(secs => 181)` })
      .where(eq(workerHeartbeat.candidateId, candidateId));
    expect((await readSetupFacts(db, candidateId)).running).toBe(false);
  });

  it("says Northstar is paused when its pool beats but is turned off", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "pipeline",
      enabled: false,
      startedAt: new Date(),
    });
    expect((await readSetupFacts(db, candidateId)).running).toBe(false);
  });

  it("doesn't count the optional browser pool as Northstar running", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: true,
      startedAt: new Date(),
    });
    expect((await readSetupFacts(db, candidateId)).running).toBe(false);
  });

  it("says Google needs reconnecting only once a connected sign-in broke (NS-320 slice 4)", async () => {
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
    const connected = (await readSetupFacts(db, candidateId)).googleWorking;
    await markGoogleGrantBroken(db, { candidateId, grantId, now });
    const broken = (await readSetupFacts(db, candidateId)).googleWorking;
    expect([connected, broken]).toEqual([true, false]);
  });

  it("counts nothing that belongs to another candidate", async () => {
    await setUpEverything(await newCandidate());
    expect(await readSetupFacts(db, candidateId)).toEqual(NONE);
  });
});
