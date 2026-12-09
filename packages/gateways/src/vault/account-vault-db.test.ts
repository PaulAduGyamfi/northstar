import { randomBytes, randomUUID } from "node:crypto";
import {
  claimSubmission,
  type Db,
  decideApprovals,
  genericPackageSchema,
  requestApproval,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbVaultPorts } from "../apply/ports.js";
import { masterKeyFrom } from "./key.js";
import { useAccountPassword } from "./open.js";
import { generateTenantPassword, storeTenantPassword } from "./store.js";

// An account step's sign-in password on the real write paths (NS-322 slice 3c): sealed here,
// then opened only through the run's live claim, whose approved generic package names the tenant.

const KEY = masterKeyFrom(randomBytes(32));
const NOW = new Date("2026-11-25T12:00:00Z");
const SHA = "e".repeat(64);
const TENANT = "workday:acme";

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

// An approved package naming `tenantKey`'s account, and a live claim under it.
async function liveClaim(tenantKey: string): Promise<string> {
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
  await db.insert(genericPackageSchema.genericApplicationPackage).values({
    candidateId,
    requestId: requested.value.requestId,
    applicationId,
    contentSha256: SHA,
    package: {
      ats: "generic",
      account: { tenantKey, mode: "sign_in", email: "applicant@example.com", noticeSha256: null },
    } as never,
  });
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS));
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

const store = (tenantKey: string) => {
  const password = generateTenantPassword();
  return storeTenantPassword(dbVaultPorts(db), KEY, {
    candidateId,
    tenantKey,
    actor: "agent:apply",
    password,
  }).then(() => password);
};

describe("useAccountPassword on the real write paths", () => {
  it("gives back the tenant's sealed password under the run's live claim", async () => {
    const password = await store(TENANT);
    const claimId = await liveClaim(TENANT);
    const opened = await useAccountPassword(dbVaultPorts(db), KEY, {
      candidateId,
      tenantKey: TENANT,
      actor: "agent:apply",
      claimId,
    });
    expect(opened.ok && opened.value.reveal()).toBe(password.reveal());
  });

  it("decrypts nothing for a tenant the approved package doesn't name", async () => {
    await store("workday:globex");
    const claimId = await liveClaim(TENANT);
    expect(
      await useAccountPassword(dbVaultPorts(db), KEY, {
        candidateId,
        tenantKey: "workday:globex",
        actor: "agent:apply",
        claimId,
      }),
    ).toEqual({ ok: false, error: { kind: "NotThisAccount" } });
  });
});
