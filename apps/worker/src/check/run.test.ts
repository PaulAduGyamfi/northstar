import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Db,
  markGoogleGrantBroken,
  saveGoogleGrant,
  schema,
  setKillSwitch,
  setProfileSetting,
  subscribePush,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { browserRuns, readDatabaseFacts } from "./run.js";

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
        requiredAnswers: false,
        pushSubscribed: false,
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

  it("checks work authorization and both sponsorship periods together with notifications (NS-378)", async () => {
    const [c] = await db
      .insert(schema.candidate)
      .values({ displayName: "Test Candidate" })
      .returning();
    if (!c) throw new Error("no candidate");
    const candidateId = CandidateId.parse(c.id);
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
    const one = await readDatabaseFacts(db);
    await setProfileSetting(db, {
      candidateId,
      field: "work_authorization",
      qualifier: "United States",
      value: "yes",
    });
    const legacy = await readDatabaseFacts(db);
    for (const field of ["needs_sponsorship_now", "needs_sponsorship_future"]) {
      await setProfileSetting(db, { candidateId, field, qualifier: "United States", value: "no" });
    }
    await subscribePush(db, candidateId, {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
      p256dh: `B${"A".repeat(86)}`,
      auth: "A".repeat(22),
    });
    const both = await readDatabaseFacts(db);
    const pick = (f: typeof one) =>
      f.reach === "ok" ? [f.profile.requiredAnswers, f.profile.pushSubscribed] : null;
    expect([pick(one), pick(legacy), pick(both)]).toEqual([
      [false, false],
      [false, false],
      [true, true],
    ]);
  });
});

describe("browserRuns (NS-378)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "northstar-browser-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("says a file this user may run runs", async () => {
    const file = join(dir, "chrome");
    await writeFile(file, "");
    await chmod(file, 0o755);
    expect(await browserRuns(file)).toBe(true);
  });

  it("refuses a file that is missing, a folder, and a file that may not be run", async () => {
    const plain = join(dir, "plain");
    await writeFile(plain, "");
    await chmod(plain, 0o644);
    expect([
      await browserRuns(join(dir, "missing")),
      await browserRuns(dir),
      await browserRuns(plain),
    ]).toEqual([false, false, false]);
  });
});
