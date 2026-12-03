import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { missingPackages } from "./application-package-read.js";
import { requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The Queue's guard (NS-316): which application package requests have no stored deterministic
// package, so Paul could never see what he approves. Synthetic data only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

const pending = async (kind: "application_package" | "answer") => {
  const r = await requestApproval(db, {
    candidateId,
    kind,
    subject: `${kind}:${randomUUID()}`,
    contentSha256: "c".repeat(64),
    facts: null,
    actor: "system",
    idempotencyKey: randomUUID(),
  });
  if (!r.ok) throw new Error(r.error.kind);
  return r.value.requestId;
};

describe("missingPackages", () => {
  it("names a package request with no stored package, and never one that has it or another kind", async () => {
    const fixture = await packageFixture(db, candidateId);
    const stored = await fixture.file();
    if (!stored.ok) throw new Error(stored.error.kind);
    const bare = await pending("application_package");
    const answer = await pending("answer");
    expect(
      await missingPackages(db, candidateId, [stored.value.requestId, bare, answer, randomUUID()]),
    ).toEqual([bare]);
  });

  it("asks nothing for an empty batch", async () => {
    expect(await missingPackages(db, candidateId, [])).toEqual([]);
  });
});
