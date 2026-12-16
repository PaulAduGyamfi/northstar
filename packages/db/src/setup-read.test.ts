import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setAddress } from "./address-write.js";
import { setContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { setFeatureSetting } from "./feature-setting-write.js";
import { PREFERENCE_DEFAULTS, savePreferences } from "./fit-write.js";
import { markGoogleGrantBroken, saveGoogleGrant } from "./google-grant-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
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
  address: false,
  factualAnswers: false,
  preferences: false,
  companySource: false,
  notifications: false,
  running: false,
  googleWorking: true,
  googleConnected: false,
  findingJobs: false,
  preparing: false,
  sending: false,
  browserReady: false,
  sendingUnpaused: true,
};

// A synthetic postal address.
const ADDRESS = {
  country: "United States",
  addressLine1: "1 Example Street",
  addressLine2: null,
  city: "Springfield",
  region: "Illinois",
  postalCode: "62701",
  county: null,
};

// Sealed bytes of the right shapes; nothing here ever opens them.
const bytes = (n: number) => new Uint8Array(n).fill(1);
const sealed = {
  masterKeyId: "a".repeat(64),
  wrappedKeyIv: bytes(12),
  wrappedKey: bytes(32),
  wrappedKeyTag: bytes(16),
  iv: bytes(12),
  ciphertext: bytes(40),
  tag: bytes(16),
};

// The settings file turning the three switches off (NS-398: with nothing named, every switch is on)
const FILE_OFF = {
  board_poll: "off",
  job_pipeline: "off",
  apply_browser: "off",
  discovery_seed: "off",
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
  for (const field of ["needs_sponsorship_now", "needs_sponsorship_future"]) {
    await setProfileSetting(db, {
      candidateId: id,
      field,
      qualifier: "United States",
      value: "no",
    });
  }
  await savePreferences(db, {
    candidateId: id,
    values: { ...PREFERENCE_DEFAULTS, titles: ["Backend Engineer"] },
    now: new Date(),
  });
  await setAddress(db, { candidateId: id, address: ADDRESS });
  await subscribePush(db, id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  });
  await recordWorkerHeartbeat(db, id, { queue: "pipeline", enabled: true, startedAt: new Date() });
  for (const key of ["board_poll", "job_pipeline", "apply_browser"]) {
    await setFeatureSetting(db, { candidateId: id, key, value: true });
  }
  await recordWorkerHeartbeat(db, id, {
    queue: "apply-browser",
    enabled: true,
    startedAt: new Date(),
  });
  await saveGoogleGrant(db, { candidateId: id, grantId: randomUUID(), now: new Date(), sealed });
}

describe("readSetupFacts (NS-297)", () => {
  it("says nothing is set up for a new candidate", async () => {
    expect(await readSetupFacts(db, candidateId, FILE_OFF)).toEqual(NONE);
  });

  it("reads every switch on when neither the app nor the settings file names it (NS-398)", async () => {
    const facts = await readSetupFacts(db, candidateId);
    expect([facts.findingJobs, facts.preparing, facts.sending]).toEqual([true, true, true]);
  });

  it("says every step is done once each record exists", async () => {
    await setUpEverything(candidateId);
    expect(await readSetupFacts(db, candidateId)).toEqual({
      resume: true,
      contact: true,
      address: true,
      factualAnswers: true,
      preferences: true,
      companySource: true,
      notifications: true,
      running: true,
      googleWorking: true,
      googleConnected: true,
      findingJobs: true,
      preparing: true,
      sending: true,
      browserReady: true,
      sendingUnpaused: true,
    });
  });

  it("keeps setup open with just a legacy sponsorship answer and work authorization", async () => {
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
    const one = (await readSetupFacts(db, candidateId)).factualAnswers;
    await setProfileSetting(db, {
      candidateId,
      field: "work_authorization",
      qualifier: "United States",
      value: "yes",
    });
    const both = (await readSetupFacts(db, candidateId)).factualAnswers;
    expect([one, both]).toEqual([false, false]);
  });

  it("requires both periods in a single authorized country and stops counting conflicting aliases", async () => {
    const save = (field: string, qualifier: string, value = "no") =>
      setProfileSetting(db, { candidateId, field, qualifier, value });
    await save("work_authorization", "US", "yes");
    await save("needs_sponsorship", "");
    await save("needs_sponsorship_now", "United States");
    await save("needs_sponsorship_future", "Canada");
    expect((await readSetupFacts(db, candidateId)).factualAnswers).toBe(false);
    await save("needs_sponsorship_future", "U.S.");
    expect((await readSetupFacts(db, candidateId)).factualAnswers).toBe(true);
    await save("needs_sponsorship_now", "USA", "yes");
    expect((await readSetupFacts(db, candidateId)).factualAnswers).toBe(false);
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
    const grantId = randomUUID();
    const now = new Date("2026-12-03T12:00:00Z");
    await saveGoogleGrant(db, { candidateId, grantId, now, sealed });
    const connected = (await readSetupFacts(db, candidateId)).googleWorking;
    await markGoogleGrantBroken(db, { candidateId, grantId, now });
    const broken = (await readSetupFacts(db, candidateId)).googleWorking;
    expect([connected, broken]).toEqual([true, false]);
  });

  it("takes a setting from the settings file when Paul hasn't set it in the app (NS-377)", async () => {
    const facts = await readSetupFacts(db, candidateId, {
      board_poll: "on",
      job_pipeline: "on",
      apply_browser: "on",
    });
    expect([facts.findingJobs, facts.preparing, facts.sending]).toEqual([true, true, true]);
  });

  it("lets Paul's setting in the app win over the settings file (NS-377)", async () => {
    await setFeatureSetting(db, { candidateId, key: "apply_browser", value: false });
    const facts = await readSetupFacts(db, candidateId, { apply_browser: "on" });
    expect(facts.sending).toBe(false);
  });

  it("says the browser isn't ready while the worker reports a missing Chromium (NS-377)", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: true,
      startedAt: new Date(),
      readiness: "no_browser",
    });
    expect((await readSetupFacts(db, candidateId)).browserReady).toBe(false);
  });

  it("says the browser isn't ready while the worker reports a headless shell (NS-377)", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: true,
      startedAt: new Date(),
      readiness: "headless_shell",
    });
    expect((await readSetupFacts(db, candidateId)).browserReady).toBe(false);
  });

  it("says the browser isn't ready when its last beat is over three minutes old (NS-377)", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: true,
      startedAt: new Date(),
    });
    await db
      .update(workerHeartbeat)
      .set({ lastSeenAt: sql`now() - make_interval(secs => 181)` })
      .where(eq(workerHeartbeat.candidateId, candidateId));
    expect((await readSetupFacts(db, candidateId)).browserReady).toBe(false);
  });

  it("says the browser isn't ready while its pool is turned off (NS-377)", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: false,
      startedAt: new Date(),
    });
    expect((await readSetupFacts(db, candidateId)).browserReady).toBe(false);
  });

  it("says sending is paused while Paul paused auto_apply (NS-377)", async () => {
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "Paused for a test",
    });
    expect((await readSetupFacts(db, candidateId)).sendingUnpaused).toBe(false);
  });

  it("says Gmail and Calendar are connected while a grant is stored, broken or not", async () => {
    const grantId = randomUUID();
    const now = new Date("2026-12-03T12:00:00Z");
    const before = (await readSetupFacts(db, candidateId)).googleConnected;
    await saveGoogleGrant(db, { candidateId, grantId, now, sealed });
    const connected = (await readSetupFacts(db, candidateId)).googleConnected;
    await markGoogleGrantBroken(db, { candidateId, grantId, now });
    const broken = (await readSetupFacts(db, candidateId)).googleConnected;
    expect([before, connected, broken]).toEqual([false, true, true]);
  });

  it("finds companies on its own while discovery is on, with no company watched", async () => {
    expect((await readSetupFacts(db, candidateId)).companySource).toBe(true);
  });

  it("has nowhere to find jobs once discovery is off or paused and no company is watched", async () => {
    const fileOff = (await readSetupFacts(db, candidateId, { discovery_seed: "off" }))
      .companySource;
    await setKillSwitch(db, {
      candidateId,
      subsystem: "source:discovery",
      enabled: false,
      actor: "user",
      reason: "Paused for a test",
    });
    const paused = (await readSetupFacts(db, candidateId)).companySource;
    await addWatch(db, {
      candidateId,
      now: new Date(),
      watch: {
        ats: "greenhouse",
        board: "example",
        url: "https://boards.greenhouse.io/example",
        tier: 2,
      },
    });
    const watched = (await readSetupFacts(db, candidateId)).companySource;
    expect([fileOff, paused, watched]).toEqual([false, false, true]);
  });

  it("counts a postal address once one is saved", async () => {
    const before = (await readSetupFacts(db, candidateId)).address;
    await setAddress(db, { candidateId, address: ADDRESS });
    expect([before, (await readSetupFacts(db, candidateId)).address]).toEqual([false, true]);
  });

  it("counts nothing that belongs to another candidate", async () => {
    await setUpEverything(await newCandidate());
    expect(await readSetupFacts(db, candidateId, FILE_OFF)).toEqual(NONE);
  });
});
