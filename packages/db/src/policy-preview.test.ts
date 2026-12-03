import { randomUUID } from "node:crypto";
import { CandidateId, type PolicyRule } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { previewPolicy } from "./policy-preview-read.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// What a rule would have sent over the last month (NS-326): the stored packages' facts through the
// Gate's evaluator, the daily limit counted per day. No rules are stored here, so every package
// the fixture files waits, and the preview alone says what a rule would do. Synthetic data only.

const NOW = new Date("2026-11-25T12:00:00Z");
const DAY = 24 * 3_600_000;
const rule: PolicyRule = {
  name: "Strong matches",
  kind: "application_package",
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, NOW);
});

afterEach(async () => {
  await close();
});

// Files a package `daysAgo` days before NOW, by the Gate's clock.
async function fileAt(fx: Awaited<ReturnType<typeof packageFixture>>, daysAgo: number) {
  await setGateClock(db, new Date(NOW.getTime() - daysAgo * DAY));
  const filed = await fx.file({ packageId: randomUUID() });
  if (!filed.ok) throw new Error(filed.error.kind);
}

describe("previewPolicy (NS-326)", () => {
  it("counts the last month's packages the rule would have sent, and leaves out older ones", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await fileAt(fx, 40);
    await fileAt(fx, 3);
    await fileAt(fx, 1);
    await setGateClock(db, NOW);
    expect(await previewPolicy(db, candidateId, rule)).toEqual({
      looked: 2,
      wouldSend: 2,
      days: 30,
    });
  });

  it("applies the daily limit per day", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await fileAt(fx, 2);
    await fileAt(fx, 2);
    await fileAt(fx, 2);
    await fileAt(fx, 1);
    await setGateClock(db, NOW);
    expect(await previewPolicy(db, candidateId, { ...rule, maxPerDay: 2 })).toEqual({
      looked: 4,
      wouldSend: 3,
      days: 30,
    });
  });

  it("sends none when the rule asks for a higher match than the packages have", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await fileAt(fx, 1);
    await setGateClock(db, NOW);
    expect(await previewPolicy(db, candidateId, { ...rule, minFit: 99 })).toEqual({
      looked: 1,
      wouldSend: 0,
      days: 30,
    });
  });

  it("never counts a request of another kind", async () => {
    await requestApproval(db, {
      candidateId,
      kind: "email_reply",
      subject: `email:${randomUUID()}`,
      contentSha256: "d".repeat(64),
      facts: null,
      actor: "agent:inbox",
      idempotencyKey: randomUUID(),
    });
    expect(await previewPolicy(db, candidateId, rule)).toEqual({
      looked: 0,
      wouldSend: 0,
      days: 30,
    });
  });
});
