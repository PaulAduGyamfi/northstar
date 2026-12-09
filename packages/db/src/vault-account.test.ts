import { randomBytes, randomUUID } from "node:crypto";
import { CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { CLAIM_STALE_AFTER_MS, claimSubmission } from "./apply-write.js";
import { decideApprovals, requestApproval, withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";
import { vaultAccess } from "./vault-schema.js";
import {
  ACCOUNT_SIGN_IN_PURPOSE,
  openAccountSecret,
  type SealedSecret,
  storeAccountSecret,
  storeSealedSecret,
} from "./vault-write.js";

// The account steps' vault opening (NS-322 slice 3c, ADR-0039 item 3) on PGlite: bound to the
// run's live claim and the tenant its approved package names. Random stand-in bytes, synthetic
// tenants; sealing and opening are packages/gateways' job.

const NOW = new Date("2026-11-25T12:00:00Z");
const PAST_UNDO = new Date(NOW.getTime() + UNDO_WINDOW_MS);
const TENANT = "workday:acme";
const SHA = "d".repeat(64);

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

const sealed = (): SealedSecret => ({
  masterKeyId: "a".repeat(64),
  wrappedKeyIv: randomBytes(12),
  wrappedKey: randomBytes(32),
  wrappedKeyTag: randomBytes(16),
  iv: randomBytes(12),
  ciphertext: randomBytes(20),
  tag: randomBytes(16),
});

const store = (tenantKey = TENANT) =>
  storeSealedSecret(db, { candidateId, tenantKey, actor: "agent:apply", sealed: sealed() });

// An approved application_package request, past its undo window, with (unless `generic` is null)
// a stored generic package for `forApplication` whose account names `tenantKey`.
async function approvedPackage(
  generic: { tenantKey: string; forApplication?: string } | null = { tenantKey: TENANT },
): Promise<{ requestId: string; decisionId: string }> {
  await setGateClock(db, NOW);
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${randomUUID()}`,
    contentSha256: SHA,
    facts: null,
    actor: "agent:apply",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const requestId = requested.value.requestId;
  if (generic) {
    // A raw row: only its link to the request, its application and its account matter here.
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId,
      applicationId: generic.forApplication ?? applicationId,
      contentSha256: SHA,
      package: {
        ats: "generic",
        account: {
          tenantKey: generic.tenantKey,
          mode: "sign_in",
          email: "applicant@example.com",
          noticeSha256: null,
        },
      } as never,
    });
  }
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, PAST_UNDO);
  return { requestId, decisionId: outcome.value.decisionId };
}

// A live generic claim under that decision.
async function claim(decisionId: string): Promise<string> {
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId,
    decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  return claimed.value.submission.submissionId;
}

const open = (claimId: string, tenantKey = TENANT) =>
  openAccountSecret(db, { candidateId, tenantKey, actor: "agent:apply", claimId });

const kindOf = (r: Awaited<ReturnType<typeof open>>) => (r.ok ? "ok" : r.error.kind);

describe("openAccountSecret", () => {
  it("hands out the tenant's newest version under the run's live claim, recorded with the claim's decision to sign in", async () => {
    await store();
    const second = await store();
    const { decisionId } = await approvedPackage();
    const opened = await open(await claim(decisionId));
    const [access] = await db.select().from(vaultAccess);
    expect([
      opened.ok && opened.value.version,
      second.ok && second.value.version,
      access?.decisionId,
      access?.purpose,
    ]).toEqual([2, 2, decisionId, ACCOUNT_SIGN_IN_PURPOSE]);
  });

  it("refuses a claim id that isn't one", async () => {
    await store();
    await approvedPackage();
    expect([kindOf(await open(randomUUID())), kindOf(await open("not-a-uuid"))]).toEqual([
      "ClaimNotLive",
      "ClaimNotLive",
    ]);
  });

  it("refuses another candidate's claim", async () => {
    await store();
    const claimId = await claim((await approvedPackage()).decisionId);
    const other = CandidateId.parse((await seedApplication(db, "awaiting_approval")).candidateId);
    await storeSealedSecret(db, {
      candidateId: other,
      tenantKey: TENANT,
      actor: "agent:apply",
      sealed: sealed(),
    });
    expect(
      kindOf(
        await openAccountSecret(db, {
          candidateId: other,
          tenantKey: TENANT,
          actor: "agent:apply",
          claimId,
        }),
      ),
    ).toBe("ClaimNotLive");
  });

  it("refuses a claim that finished", async () => {
    await store();
    const claimId = await claim((await approvedPackage()).decisionId);
    await db
      .update(applySubmission)
      .set({ status: "needs_human", reason: "outcome_unknown", finishedAt: PAST_UNDO })
      .where(eq(applySubmission.id, claimId));
    expect(kindOf(await open(claimId))).toBe("ClaimNotLive");
  });

  it("refuses a claim past the stale-claim limit, whose run may be dead", async () => {
    await store();
    const claimId = await claim((await approvedPackage()).decisionId);
    await setGateClock(db, new Date(PAST_UNDO.getTime() + CLAIM_STALE_AFTER_MS));
    expect(kindOf(await open(claimId))).toBe("ClaimNotLive");
  });

  it("refuses when the claim's approval was withdrawn", async () => {
    await store();
    const { requestId, decisionId } = await approvedPackage();
    const claimId = await claim(decisionId);
    const withdrawn = await withdrawApproval(db, { candidateId, requestId, by: "user" });
    expect([withdrawn.ok, kindOf(await open(claimId))]).toEqual([true, "NotApproved"]);
  });

  it("refuses another tenant than the one the approved package names", async () => {
    await store("workday:globex");
    const claimId = await claim((await approvedPackage()).decisionId);
    expect(kindOf(await open(claimId, "workday:globex"))).toBe("NotThisAccount");
  });

  it("refuses when the approved request holds no generic package", async () => {
    await store();
    const claimId = await claim((await approvedPackage(null)).decisionId);
    expect(kindOf(await open(claimId))).toBe("NotThisAccount");
  });

  it("refuses a package filed for another application than the claim's", async () => {
    await store();
    const other = await seedApplication(db, "awaiting_approval");
    const { decisionId } = await approvedPackage({
      tenantKey: TENANT,
      forApplication: other.applicationId,
    });
    expect(kindOf(await open(await claim(decisionId)))).toBe("NotThisAccount");
  });

  it("opens nothing while the vault is locked", async () => {
    await store();
    const claimId = await claim((await approvedPackage()).decisionId);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "vault",
      enabled: false,
      actor: "user",
      reason: "test",
    });
    expect([kindOf(await open(claimId)), (await db.select().from(vaultAccess)).length]).toEqual([
      "VaultLocked",
      0,
    ]);
  });

  it("says so when the tenant has no password, recording no access", async () => {
    const claimId = await claim((await approvedPackage()).decisionId);
    expect([kindOf(await open(claimId)), (await db.select().from(vaultAccess)).length]).toEqual([
      "SecretNotFound",
      0,
    ]);
  });

  it("refuses an actor that isn't an agent before reading anything", async () => {
    const claimId = await claim((await approvedPackage()).decisionId);
    expect(
      await openAccountSecret(db, { candidateId, tenantKey: TENANT, actor: "user", claimId }),
    ).toEqual({ ok: false, error: { kind: "InvalidVaultInput", field: "actor" } });
  });
});

describe("storeAccountSecret", () => {
  const storeFor = (claimId: string, tenantKey = TENANT) =>
    storeAccountSecret(db, {
      candidateId,
      tenantKey,
      actor: "agent:apply",
      claimId,
      sealed: sealed(),
    });

  it("stores the tenant's next version under the run's live claim", async () => {
    await store();
    const claimId = await claim((await approvedPackage()).decisionId);
    const stored = await storeFor(claimId);
    expect(stored.ok && stored.value.version).toBe(2);
  });

  it("refuses another tenant than the one the approved package names, storing nothing", async () => {
    const claimId = await claim((await approvedPackage()).decisionId);
    const stored = await storeFor(claimId, "workday:globex");
    expect([stored, await db.select().from(vaultAccess)]).toEqual([
      { ok: false, error: { kind: "NotThisAccount" } },
      [],
    ]);
  });

  it("refuses a claim that isn't live", async () => {
    await approvedPackage();
    expect(await storeFor(randomUUID())).toEqual({ ok: false, error: { kind: "ClaimNotLive" } });
  });
});
