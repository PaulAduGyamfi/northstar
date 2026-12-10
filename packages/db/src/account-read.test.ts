import { randomBytes, randomUUID } from "node:crypto";
import { CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { CLAIM_STALE_AFTER_MS, claimSubmission } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import {
  beginAccountCreation,
  countAccountsStartedToday,
  readAccountTenant,
  registerTenant,
} from "./tenant-write.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";
import { hasTenantSecret, storeSealedSecret } from "./vault-write.js";

// What the account steps read before acting (NS-322 slice 3d) on PGlite. Synthetic tenants and
// example.com addresses only.

const NOW = new Date("2026-11-25T12:00:00Z");
const PAST_UNDO = new Date(NOW.getTime() + UNDO_WINDOW_MS);
const TENANT = {
  tenantKey: "workday:globex",
  tenantUrl: "https://globex.wd1.example.com/careers",
  accountEmail: "applicant+ns-abc123@example.com",
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(async () => {
  await close();
});

const register = () => registerTenant(db, { candidateId, ...TENANT });
const read = () => readAccountTenant(db, candidateId, TENANT.tenantKey);

// A live submission claim, as a run holds while it creates an account.
async function liveClaim(): Promise<string> {
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: "c".repeat(64),
    facts: null,
    actor: "agent:apply",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, PAST_UNDO);
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId,
    decisionId: outcome.value.decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  return claimed.value.submission.submissionId;
}

describe("readAccountTenant", () => {
  it("reads nothing for a tenant that isn't registered", async () => {
    expect(await read()).toBeNull();
  });

  it("reads a new tenant as none, with its registry email and site and no start", async () => {
    await register();
    expect(await read()).toEqual({
      status: "none",
      email: TENANT.accountEmail,
      tenantUrl: TENANT.tenantUrl,
      paulOwned: false,
      startedByClaim: null,
      startClaimLive: false,
    });
  });

  it("names the claim that started the account and says its run is still live", async () => {
    await register();
    const claimId = await liveClaim();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
      claimId,
    });
    const view = await read();
    expect([view?.status, view?.startedByClaim, view?.startClaimLive]).toEqual([
      "creating",
      claimId,
      true,
    ]);
  });

  it("says the starting claim's run is no longer live once it finished", async () => {
    await register();
    const claimId = await liveClaim();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
      claimId,
    });
    await db
      .update(applySubmission)
      .set({ status: "needs_human", reason: "outcome_unknown", finishedAt: PAST_UNDO })
      .where(eq(applySubmission.id, claimId));
    expect((await read())?.startClaimLive).toBe(false);
  });

  it("says the starting claim's run is no longer live past the stale-claim limit", async () => {
    await register();
    const claimId = await liveClaim();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
      claimId,
    });
    await setGateClock(db, new Date(PAST_UNDO.getTime() + CLAIM_STALE_AFTER_MS));
    expect((await read())?.startClaimLive).toBe(false);
  });
});

describe("countAccountsStartedToday", () => {
  it("counts today's starts by the Gate's clock and none from yesterday", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    const today = await countAccountsStartedToday(db, candidateId);
    await setGateClock(db, new Date("2026-11-26T00:00:00Z"));
    expect([today, await countAccountsStartedToday(db, candidateId)]).toEqual([1, 0]);
  });
});

describe("hasTenantSecret", () => {
  it("says whether a tenant has a sealed password, and nothing else", async () => {
    const before = await hasTenantSecret(db, candidateId, TENANT.tenantKey);
    await storeSealedSecret(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
      sealed: {
        masterKeyId: "a".repeat(64),
        wrappedKeyIv: randomBytes(12),
        wrappedKey: randomBytes(32),
        wrappedKeyTag: randomBytes(16),
        iv: randomBytes(12),
        ciphertext: randomBytes(20),
        tag: randomBytes(16),
      },
    });
    expect([before, await hasTenantSecret(db, candidateId, TENANT.tenantKey)]).toEqual([
      false,
      true,
    ]);
  });
});
