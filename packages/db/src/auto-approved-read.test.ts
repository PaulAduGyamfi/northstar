import { CandidateId, PROFILE_RULE_NAME } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { undoDecision, withdrawApproval } from "./approval-write.js";
import { readUndoableAutoApprovals } from "./auto-approved-read.js";
import type { Db } from "./db.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// NS-416: the applications a rule approved that Paul can still stop from Activity. Synthetic.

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

async function autoApproved() {
  const fx = await packageFixture(db, candidateId, { now: NOW, profileRule: true });
  const filed = await fx.file();
  if (!filed.ok || filed.value.decision === null) throw new Error("not auto-approved");
  return filed.value;
}

describe("readUndoableAutoApprovals (NS-416)", () => {
  it("lists an application a rule approved inside its undo window", async () => {
    const filed = await autoApproved();
    const listed = await readUndoableAutoApprovals(db, candidateId);
    expect(listed.map((a) => [a.requestId, a.decisionId, a.ruleName])).toEqual([
      [filed.requestId, filed.decision?.decisionId, PROFILE_RULE_NAME],
    ]);
  });

  it("leaves it out once its undo window has passed", async () => {
    await autoApproved();
    await setGateClock(db, new Date(NOW.getTime() + 3 * 60_000));
    expect(await readUndoableAutoApprovals(db, candidateId)).toEqual([]);
  });

  it("leaves it out once Paul undid it", async () => {
    const filed = await autoApproved();
    const undone = await undoDecision(db, {
      candidateId,
      decisionId: filed.decision?.decisionId ?? "",
    });
    expect(undone.ok).toBe(true);
    expect(await readUndoableAutoApprovals(db, candidateId)).toEqual([]);
  });

  it("leaves out a withdrawn request", async () => {
    const filed = await autoApproved();
    const withdrawn = await withdrawApproval(db, {
      candidateId,
      requestId: filed.requestId,
      by: "user",
    });
    expect(withdrawn.ok).toBe(true);
    expect(await readUndoableAutoApprovals(db, candidateId)).toEqual([]);
  });

  it("lists nothing for a package that waits for Paul", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    await fx.file();
    expect(await readUndoableAutoApprovals(db, candidateId)).toEqual([]);
  });
});
