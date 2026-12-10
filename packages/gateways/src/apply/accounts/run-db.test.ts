import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  claimSubmission,
  type Db,
  decideApprovals,
  genericPackageSchema,
  hasTenantSecret,
  listConsentRecords,
  readAccountTenant,
  registerTenant,
  requestApproval,
  setConsentPolicy,
  setKillSwitch,
  vaultAccess,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { masterKeyFrom } from "../../vault/key.js";
import type { VaultSecret } from "../../vault/secret.js";
import { generateTenantPassword } from "../../vault/store.js";
import { deferredGenericDriver } from "../browser/deferred.js";
import type { GenericFormDriver } from "../generic-driver.js";
import { ACCOUNT_CREATE_SUBSYSTEM, dbAccountPorts, dbAccountSteps } from "./ports.js";
import { type AccountSite, type Notice, runAccountSteps } from "./run.js";
import type { VerificationPort } from "./verification.js";

// The account steps on the real write paths (NS-322 slice 3d): the engine over dbAccountPorts on
// PGlite, with a fake site and verification wait. Synthetic tenants, example.com addresses and
// generated passwords only.

const KEY = masterKeyFrom(randomBytes(32));
const NOW = new Date("2026-11-25T12:00:00Z");
const SHA = "f".repeat(64);
const TENANT = {
  tenantKey: "workday:acme",
  tenantUrl: "https://acme.wd1.example.com/careers",
  accountEmail: "applicant+ns-abc123@example.com",
};
const TERMS: Notice = {
  id: "terms",
  kind: "terms",
  required: false,
  tickAllowed: true,
  url: "https://acme.wd1.example.com/careers",
  text: "Acme Candidate Terms. We keep your application for two years.",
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
  await registerTenant(db, { candidateId, ...TENANT });
});

afterEach(async () => {
  await close();
});

// An approved generic package naming the tenant's account, and this run's live claim under it.
async function liveClaim(mode: "create" | "sign_in"): Promise<string> {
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
      account: {
        tenantKey: TENANT.tenantKey,
        mode,
        email: TENANT.accountEmail,
        noticeSha256: null,
      },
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

// A site that accepts every step, keeping what it was typed.
function fakeSite(typed: string[]): AccountSite {
  const keep = (password: VaultSecret) => typed.push(password.reveal());
  return {
    senderDomains: ["myworkday.example.com"],
    linkHosts: [],
    tenantLabel: "Acme",
    ats: "Workday",
    openSignUp: async () => ({ ok: true, value: { notices: [TERMS] } }),
    submitSignUp: async ({ password }) => {
      keep(password);
      return { ok: true, value: "sent" };
    },
    signIn: async ({ password }) => {
      keep(password);
      return { ok: true, value: "signed_in" };
    },
    requestReset: async () => ({ ok: true, value: "sent" }),
    finishReset: async ({ password }) => {
      keep(password);
      return { ok: true, value: "done" };
    },
    enterVerification: async () => ({ ok: true, value: "done" }),
    resend: async () => ({ ok: true, value: "sent" }),
  };
}

const verified: VerificationPort = {
  open: async () => ({ ok: true, windowId: "w1" }),
  wait: async () => ({
    status: "verified",
    windowId: "w1",
    kind: "link",
    secret: { reveal: () => "https://myworkday.example.com/verify" },
  }),
};

const run = (mode: "create" | "sign_in", claimId: string, typed: string[]) =>
  runAccountSteps(
    dbAccountPorts(
      db,
      KEY,
      { candidateId, tenantKey: TENANT.tenantKey, claimId },
      { site: fakeSite(typed), verification: verified },
    ),
    {
      candidateId,
      claimId,
      account: {
        tenantKey: TENANT.tenantKey,
        mode,
        email: TENANT.accountEmail,
        noticeSha256: null,
      },
    },
  );

describe("the account steps on the real write paths", () => {
  it("creates an account: the start names the claim, the password is sealed, the notice kept, the tenant active", async () => {
    const claimId = await liveClaim("create");
    const typed: string[] = [];
    const outcome = await run("create", claimId, typed);
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    const consents = await listConsentRecords(db, candidateId);
    expect([
      outcome,
      tenant?.status,
      tenant?.startedByClaim,
      await hasTenantSecret(db, candidateId, TENANT.tenantKey),
      consents.map((c) => c.kind),
      typed.length,
      typed[0] === typed[1],
    ]).toEqual([{ kind: "ready" }, "active", claimId, true, ["terms"], 2, true]);
  });

  it("signs in to an active account with its sealed password, opened under the run's claim", async () => {
    const created = await liveClaim("create");
    const first: string[] = [];
    await run("create", created, first);
    // The same live claim stands in for a later run's: the vault binds to the claim, not the mode.
    const before = (await db.select().from(vaultAccess)).length;
    const typed: string[] = [];
    const outcome = await run("sign_in", created, typed);
    const after = await db.select().from(vaultAccess);
    expect([outcome, typed, after.length - before, after.at(-1)?.purpose]).toEqual([
      { kind: "ready" },
      [first[0]],
      1,
      "sign_in",
    ]);
  });

  it("holds a new account back while account creation is paused, writing nothing", async () => {
    const claimId = await liveClaim("create");
    await setKillSwitch(db, {
      candidateId,
      subsystem: ACCOUNT_CREATE_SUBSYSTEM,
      enabled: false,
      actor: "system",
      reason: "test",
    });
    const typed: string[] = [];
    const outcome = await run("create", claimId, typed);
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([outcome, tenant?.status, typed]).toEqual([
      { kind: "held_back", reason: "paused" },
      "none",
      [],
    ]);
  });

  it("stops at the notice under ask per site, keeping no consent, and hands the tenant to Paul", async () => {
    const claimId = await liveClaim("create");
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    const typed: string[] = [];
    const outcome = await runAccountSteps(
      dbAccountPorts(
        db,
        KEY,
        { candidateId, tenantKey: TENANT.tenantKey, claimId },
        { site: fakeSite(typed), verification: verified },
      ),
      {
        candidateId,
        claimId,
        account: {
          tenantKey: TENANT.tenantKey,
          mode: "create",
          email: TENANT.accountEmail,
          noticeSha256: createHash("sha256").update(TERMS.text, "utf8").digest("hex"),
        },
      },
    );
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([outcome, await listConsentRecords(db, candidateId), tenant?.status, typed]).toEqual([
      { kind: "needs_human", reason: "consent" },
      [],
      "needs_human",
      [],
    ]);
  });
});

describe("dbAccountPorts", () => {
  const portsFor = (tenantKey: string, claimId: string) =>
    dbAccountPorts(
      db,
      KEY,
      { candidateId, tenantKey, claimId },
      { site: fakeSite([]), verification: verified },
    );

  it("answers daily_limit when the locked count finds today's starts used up, writing nothing", async () => {
    const claimId = await liveClaim("create");
    for (const n of [1, 2, 3]) {
      const key = `workday:other${n}`;
      await registerTenant(db, {
        candidateId,
        tenantKey: key,
        tenantUrl: `https://other${n}.wd1.example.com/careers`,
        accountEmail: TENANT.accountEmail,
      });
      await portsFor(key, claimId).beginCreation();
    }
    const begun = await portsFor(TENANT.tenantKey, claimId).beginCreation();
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([begun, tenant?.status]).toEqual([{ won: false, reason: "daily_limit" }, "none"]);
  });

  it("answers a plain loss to a second start on a tenant already started", async () => {
    const claimId = await liveClaim("create");
    const ports = portsFor(TENANT.tenantKey, claimId);
    expect([await ports.beginCreation(), await ports.beginCreation()]).toEqual([
      { won: true },
      { won: false },
    ]);
  });

  it("answers false for a move from a status that isn't current, writing nothing", async () => {
    const claimId = await liveClaim("create");
    const moved = await portsFor(TENANT.tenantKey, claimId).move(
      "creating",
      "verifying",
      "signed_up",
    );
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([moved, tenant?.status]).toEqual([false, "none"]);
  });

  it("seals nothing for a tenant the run's approved package doesn't name", async () => {
    const claimId = await liveClaim("create");
    await registerTenant(db, {
      candidateId,
      tenantKey: "workday:globex",
      tenantUrl: "https://globex.wd1.example.com/careers",
      accountEmail: TENANT.accountEmail,
    });
    const sealed = await portsFor("workday:globex", claimId).sealPassword(generateTenantPassword());
    expect([sealed, await hasTenantSecret(db, candidateId, "workday:globex")]).toEqual([
      false,
      false,
    ]);
  });
});

describe("dbAccountSteps (NS-322 slice 3d-2b)", () => {
  const APPLY_URL = "https://acme.wd1.myworkdayjobs.com/External/job/Remote/Engineer_R1";
  const ACCOUNT = {
    tenantKey: TENANT.tenantKey,
    mode: "create" as const,
    email: TENANT.accountEmail,
    noticeSha256: null,
  };

  // A browser whose account view hands back the fake site, keeping what it was asked.
  function driverWith(view: AccountSite | null) {
    const asked: unknown[] = [];
    const nothing = async (): Promise<never> => {
      throw new Error("the form is never reached here");
    };
    const driver: GenericFormDriver = {
      open: nothing,
      fillAndSubmit: nothing,
      close: async () => {},
      ...(view === null
        ? {}
        : {
            accountSite: async (input: { applyUrl: string; tenantKey: string }) => {
              asked.push(input);
              return view;
            },
          }),
    };
    return { driver, asked };
  }

  it("prechecks from the stored tenant: a new account waits while account creation is paused", async () => {
    const steps = dbAccountSteps(db, { masterKey: async () => KEY, verification: verified });
    const before = await steps.precheck(candidateId, ACCOUNT);
    await setKillSwitch(db, {
      candidateId,
      subsystem: ACCOUNT_CREATE_SUBSYSTEM,
      enabled: false,
      actor: "system",
      reason: "test",
    });
    expect([before, await steps.precheck(candidateId, ACCOUNT)]).toEqual([
      "go",
      { heldBack: "paused" },
    ]);
  });

  it("runs the steps on the browser's account view for the package's own apply URL and tenant", async () => {
    const claimId = await liveClaim("create");
    const typed: string[] = [];
    const { driver, asked } = driverWith(fakeSite(typed));
    const steps = dbAccountSteps(db, { masterKey: async () => KEY, verification: verified });
    const outcome = await steps.run({
      candidateId,
      claimId,
      account: ACCOUNT,
      applyUrl: APPLY_URL,
      driver,
    });
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([outcome, asked, tenant?.status]).toEqual([
      { kind: "ready" },
      [{ applyUrl: APPLY_URL, tenantKey: TENANT.tenantKey }],
      "active",
    ]);
  });

  it("reads no vault key when the started browser turns out to have no account view", async () => {
    const claimId = await liveClaim("create");
    let keyReads = 0;
    const steps = dbAccountSteps(db, {
      masterKey: async () => {
        keyReads += 1;
        return KEY;
      },
      verification: verified,
    });
    // The worker's own shape: a deferred browser always offers the view, and only the started
    // one knows whether it has it.
    const driver = deferredGenericDriver(async () => driverWith(null).driver);
    const failure = await steps
      .run({ candidateId, claimId, account: ACCOUNT, applyUrl: APPLY_URL, driver })
      .catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
    expect([failure, keyReads]).toEqual(["the driver has no account view", 0]);
  });

  it("stops at the registry before loading the site or reading the key: an unregistered tenant", async () => {
    const claimId = await liveClaim("create");
    let keyReads = 0;
    const steps = dbAccountSteps(db, {
      masterKey: async () => {
        keyReads += 1;
        return KEY;
      },
      verification: verified,
    });
    const { driver, asked } = driverWith(fakeSite([]));
    const outcome = await steps.run({
      candidateId,
      claimId,
      account: { ...ACCOUNT, tenantKey: "workday:globex" },
      applyUrl: APPLY_URL,
      driver,
    });
    expect([outcome, asked, keyReads]).toEqual([
      { kind: "needs_human", reason: "not_registered" },
      [],
      0,
    ]);
  });

  it("hands a browser with no account view to Paul without reading the vault key", async () => {
    const claimId = await liveClaim("create");
    let keyReads = 0;
    const steps = dbAccountSteps(db, {
      masterKey: async () => {
        keyReads += 1;
        return KEY;
      },
      verification: verified,
    });
    const outcome = await steps.run({
      candidateId,
      claimId,
      account: ACCOUNT,
      applyUrl: APPLY_URL,
      driver: driverWith(null).driver,
    });
    const tenant = await readAccountTenant(db, candidateId, TENANT.tenantKey);
    expect([outcome, keyReads, tenant?.status]).toEqual([
      { kind: "needs_human", reason: "page_changed" },
      0,
      "none",
    ]);
  });
});
