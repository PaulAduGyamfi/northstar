import { randomUUID } from "node:crypto";
import { CandidateId, PROFILE_RULE_NAME } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setApprovalPolicies } from "./approval-write.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// ADR-0050's built-in "Your profile only" rule against the Gate's other guards: each still keeps a
// package built only from Paul's details waiting. The fixture's package is in the queue band with
// no filled field, so the built-in rule would send it. Synthetic data only.

const NOW = new Date("2026-12-10T12:00:00Z");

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

afterEach(() => close());

describe("the built-in profile rule and the Gate's other guards (NS-407)", () => {
  it("sends the fixture's package when nothing else holds it", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const filed = await fx.file();
    expect(filed.ok ? filed.value.outcome : filed.error).toEqual({
      auto: true,
      rule: PROFILE_RULE_NAME,
    });
  });

  it("never sends an application once offered the by-hand exit (#794)", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const recorded = await recordPackageNeedsHuman(db, {
      candidateId,
      applicationId: fx.applicationId,
      reasons: { apply_by_hand: 1 },
      basis: "a".repeat(64),
    });
    if (!recorded.ok) throw new Error(recorded.error.kind);
    const filed = await fx.file({ packageId: randomUUID() });
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "offered_by_hand" },
      null,
    ]);
  });

  it("never sends a resume Claude reworded (NS-187)", async () => {
    const fx = await packageFixture(db, candidateId, {
      now: NOW,
      profileRule: true,
      reworded: true,
    });
    const filed = await fx.file();
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "reworded_resume" },
      null,
    ]);
  });

  it("stops at the daily limit Paul set on his own rule", async () => {
    const set = await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "strong fit",
          kind: "application_package",
          minFit: 0,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 100,
          maxPerDay: 1,
        },
      ],
    });
    if (!set.ok) throw new Error("policy set refused");
    const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
    const first = await fx.file();
    const second = await fx.file({ packageId: randomUUID() });
    expect(
      [first, second].map((r) =>
        r.ok ? [r.value.outcome, r.value.decision?.ruleName ?? null] : r.error,
      ),
    ).toEqual([
      [{ auto: true, rule: "strong fit" }, "strong fit"],
      [{ auto: false, why: [{ rule: "strong fit", failed: ["daily_limit"] }] }, null],
    ]);
  });
});
