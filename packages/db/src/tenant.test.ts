import { randomUUID } from "node:crypto";
import { CandidateId, MAX_NEW_TENANTS_PER_DAY } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSubmission } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import { consentPolicy, consentRecord } from "./consent-schema.js";
import {
  listConsentRecords,
  readConsentPolicy,
  readConsentText,
  recordConsent,
  setConsentPolicy,
} from "./consent-write.js";
import type { Db } from "./db.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { domainEvent } from "./schema.js";
import { employerTenant, tenantAccountStatus } from "./tenant-schema.js";
import {
  beginAccountCreation,
  listTenants,
  markAccountPaulOwned,
  moveAccount,
  registerTenant,
} from "./tenant-write.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";

// The tenant registry and consent records (NS-124) on PGlite. Synthetic tenants, example.com
// addresses and made-up notice text only.
const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const NOW = new Date("2026-11-25T12:00:00Z");
const TENANT = {
  tenantKey: "workday:globex",
  tenantUrl: "https://globex.wd1.example.com/careers",
  accountEmail: "applicant+ns-abc123@example.com",
};
const NOTICE = {
  tenantKey: "workday:globex",
  kind: "privacy" as const,
  noticeUrl: "https://globex.example.com/privacy",
  text: "Globex Candidate Privacy Notice. We keep your application for two years.",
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
const events = (type: string) => db.select().from(domainEvent).where(eq(domainEvent.type, type));

describe("registerTenant", () => {
  it("stores a tenant once with status none, and returns the same row the second time", async () => {
    const first = await register();
    const second = await register();
    expect([first.ok && first.value.created, second.ok && second.value.created]).toEqual([
      true,
      false,
    ]);
    expect(first.ok && second.ok && first.value.tenantId === second.value.tenantId).toBe(true);
    expect(await db.select().from(employerTenant)).toHaveLength(1);
    expect((await listTenants(db, candidateId)).map((t) => [t.tenantKey, t.ats, t.status])).toEqual(
      [["workday:globex", "workday", "none"]],
    );
  });

  it("refuses a tenant key, URL or email that breaks the rules, and stores nothing", async () => {
    const bad = [
      { ...TENANT, tenantKey: "Workday:Globex" },
      { ...TENANT, tenantUrl: "http://globex.example.com" },
      { ...TENANT, tenantUrl: "javascript:alert(1)" },
      { ...TENANT, accountEmail: "not an email" },
    ];
    const results = await Promise.all(bad.map((b) => registerTenant(db, { candidateId, ...b })));
    expect(results.map((r) => !r.ok && r.error.kind)).toEqual([
      "InvalidTenant",
      "InvalidTenant",
      "InvalidTenant",
      "InvalidTenant",
    ]);
    expect(await db.select().from(employerTenant)).toEqual([]);
  });

  it("the database refuses a non-https URL or an ATS that doesn't match the key", async () => {
    const row = { candidateId, ...TENANT, ats: "workday", createdAt: NOW };
    expect(
      await sqlState(
        db.insert(employerTenant).values({ ...row, tenantUrl: "http://x.example.com" }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(await sqlState(db.insert(employerTenant).values({ ...row, ats: "greenhouse" }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it("writes a tenant.registered event with the key and ATS, never the email or URL", async () => {
    await register();
    const [e] = await events("tenant.registered");
    expect(e?.payload).toEqual({ tenantKey: "workday:globex", ats: "workday" });
    expect(JSON.stringify([e?.payload, e?.reason, e?.inputsSummary])).not.toMatch(/example\.com/);
  });
});

describe("beginAccountCreation (ACC-006)", () => {
  // PGlite has one connection, so this runs the two callers one after the other. It proves the
  // `none`-is-still-current check; the row lock that makes them wait needs a real Postgres.
  it("a second beginAccountCreation gets AlreadyStarted and stores nothing", async () => {
    await register();
    const [a, b] = await Promise.all([
      beginAccountCreation(db, { candidateId, tenantKey: TENANT.tenantKey, actor: "agent:apply" }),
      beginAccountCreation(db, { candidateId, tenantKey: TENANT.tenantKey, actor: "agent:apply" }),
    ]);
    const outcomes = [a, b].map((r) => (r.ok ? "started" : r.error.kind)).sort();
    expect(outcomes).toEqual(["AlreadyStarted", "started"]);
    expect(await db.select().from(tenantAccountStatus)).toHaveLength(1);
  });

  it("tells a later caller the account's current status instead of creating another", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "active",
      reason: "created",
      actor: "agent:apply",
    });
    const again = await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    expect(again).toEqual({ ok: false, error: { kind: "AlreadyStarted", status: "active" } });
  });

  it("answers NotFound for a tenant that isn't registered", async () => {
    const r = await beginAccountCreation(db, {
      candidateId,
      tenantKey: "workday:initech",
      actor: "agent:apply",
    });
    expect(r).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("moveAccount", () => {
  it("records each move, and listTenants shows the newest status", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    const r = await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "verifying",
      reason: "email_sent",
      actor: "agent:apply",
    });
    expect(r).toEqual({ ok: true, value: { status: "verifying" } });
    const [t] = await listTenants(db, candidateId);
    expect([t?.status, t?.changedAt?.toISOString()]).toEqual(["verifying", NOW.toISOString()]);
  });

  it("refuses a move from a status that is no longer current, and stores nothing", async () => {
    await register();
    const r = await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "active",
      reason: "created",
      actor: "agent:apply",
    });
    expect(r).toEqual({
      ok: false,
      error: { kind: "StaleStatus", expected: "creating", actual: "none" },
    });
    expect(await db.select().from(tenantAccountStatus)).toEqual([]);
  });

  it("refuses a move the state machine doesn't allow", async () => {
    await register();
    const r = await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "none",
      to: "active",
      reason: "created",
      actor: "user",
    });
    expect(r.ok || r.error.kind).toBe("IllegalAccountMove");
  });

  it("lets only Paul take an account out of needs_human, so an agent can't restart creation", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    const move = (to: "none" | "active", actor: "agent:apply" | "user") =>
      moveAccount(db, {
        candidateId,
        tenantKey: TENANT.tenantKey,
        from: "needs_human",
        to,
        reason: "paul_finished",
        actor,
      });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "needs_human",
      reason: "challenge",
      actor: "agent:apply",
    });
    expect([await move("none", "agent:apply"), await move("active", "agent:apply")]).toEqual([
      { ok: false, error: { kind: "NotPaulsMove" } },
      { ok: false, error: { kind: "NotPaulsMove" } },
    ]);
    expect(await db.select().from(tenantAccountStatus)).toHaveLength(2);
    expect(await move("none", "user")).toEqual({ ok: true, value: { status: "none" } });
  });

  it("refuses a reason that isn't a lowercase code", async () => {
    await register();
    const r = await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "none",
      to: "creating",
      reason: "Paul said so at paul@example.com",
      actor: "user",
    });
    expect(r).toEqual({ ok: false, error: { kind: "InvalidReason" } });
  });

  it("writes an account_changed event with the key, statuses and reason only", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    const [e] = await events("tenant.account_changed");
    expect(e?.payload).toEqual({
      tenantKey: "workday:globex",
      ats: "workday",
      from: "none",
      to: "creating",
      reason: "started",
    });
  });
});

describe('Paul\'s "I already have an account here" mark (ADR-0039 item 3, NS-322)', () => {
  // His own account uses his plain address, not a tenant tag.
  const MINE = { ...TENANT, accountEmail: "applicant@example.com" };
  const mark = () => markAccountPaulOwned(db, { candidateId, ...MINE });
  const lastMove = async () =>
    (await db.select().from(tenantAccountStatus).orderBy(tenantAccountStatus.position)).at(-1);

  it("registers the tenant as Paul's and moves it from none to needs_human, reason paul_owned", async () => {
    const result = await mark();
    const move = await lastMove();
    expect([
      result,
      move && [move.fromStatus, move.toStatus, move.reason, move.actor],
      (await events("tenant.registered"))[0]?.actor,
    ]).toEqual([
      { ok: true, value: { status: "needs_human", alreadyMarked: false } },
      ["none", "needs_human", "paul_owned", "user"],
      "user",
    ]);
  });

  it("listTenants shows a marked tenant as Paul's own, and any other as not", async () => {
    await mark();
    const other = { ...TENANT, tenantKey: "workday:zeta", tenantUrl: "https://zeta.example.com" };
    await registerTenant(db, { candidateId, ...other });
    const list = await listTenants(db, candidateId);
    expect(list.map((t) => [t.tenantKey, t.paulOwned])).toEqual([
      [TENANT.tenantKey, true],
      ["workday:zeta", false],
    ]);
  });

  it("answers the same when Paul marks it twice, and stores one move", async () => {
    await mark();
    const again = await mark();
    expect([again, (await db.select().from(tenantAccountStatus)).length]).toEqual([
      { ok: true, value: { status: "needs_human", alreadyMarked: true } },
      1,
    ]);
  });

  it("refuses a tenant Northstar already started, naming its status, and moves nothing", async () => {
    await registerTenant(db, { candidateId, ...MINE });
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    expect([await mark(), (await db.select().from(tenantAccountStatus)).length]).toEqual([
      { ok: false, error: { kind: "AlreadyStarted", status: "creating" } },
      1,
    ]);
  });

  it("marks a tenant registered earlier under another address, so no account starts there", async () => {
    await register();
    const result = await mark();
    const start = await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    expect([result, start.ok]).toEqual([
      { ok: true, value: { status: "needs_human", alreadyMarked: false } },
      false,
    ]);
  });

  it("keeps the registry's first address when Paul marks under another one", async () => {
    await register();
    await mark();
    const [row] = await db.select().from(employerTenant);
    expect(row?.accountEmail).toBe(TENANT.accountEmail);
  });

  it("answers already marked with the current status after Paul moved his tenant on", async () => {
    await mark();
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "needs_human",
      to: "active",
      reason: "paul_finished",
      actor: "user",
    });
    expect(await mark()).toEqual({ ok: true, value: { status: "active", alreadyMarked: true } });
  });

  it("refuses an invalid tenant and stores nothing", async () => {
    const bad = await markAccountPaulOwned(db, { candidateId, ...MINE, tenantUrl: "http://x" });
    expect([bad, (await db.select().from(employerTenant)).length]).toEqual([
      { ok: false, error: { kind: "InvalidTenant" } },
      0,
    ]);
  });

  it("lets no one but Paul, and no other reason, move a tenant from none to needs_human", async () => {
    await register();
    const move = (actor: "user" | "agent:apply", reason: string) =>
      moveAccount(db, {
        candidateId,
        tenantKey: TENANT.tenantKey,
        from: "none",
        to: "needs_human",
        reason,
        actor,
      });
    expect([
      await move("agent:apply", "paul_owned"),
      await move("user", "challenge"),
      (await db.select().from(tenantAccountStatus)).length,
    ]).toEqual([
      { ok: false, error: { kind: "NotPaulsMove" } },
      { ok: false, error: { kind: "NotPaulsMove" } },
      0,
    ]);
  });

  it("refuses the paul_owned reason on any other move, by anyone, and stores nothing more", async () => {
    await register();
    const at = { candidateId, tenantKey: TENANT.tenantKey };
    await beginAccountCreation(db, { ...at, actor: "agent:apply" });
    const move = (actor: "user" | "agent:apply") =>
      moveAccount(db, { ...at, from: "creating", to: "needs_human", reason: "paul_owned", actor });
    expect([
      await move("agent:apply"),
      await move("user"),
      (await db.select().from(tenantAccountStatus)).length,
    ]).toEqual([
      { ok: false, error: { kind: "NotPaulsMove" } },
      { ok: false, error: { kind: "NotPaulsMove" } },
      1,
    ]);
  });

  it("never lets the tenant back to none, even by Paul, so no second account can start", async () => {
    await mark();
    const back = await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "needs_human",
      to: "none",
      reason: "no_account",
      actor: "user",
    });
    const start = await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    expect([back, start, (await db.select().from(tenantAccountStatus)).length]).toEqual([
      { ok: false, error: { kind: "PaulOwned" } },
      { ok: false, error: { kind: "AlreadyStarted", status: "needs_human" } },
      1,
    ]);
  });

  it("still lets Paul take any other tenant from needs_human back to none", async () => {
    await register();
    const at = { candidateId, tenantKey: TENANT.tenantKey };
    await beginAccountCreation(db, { ...at, actor: "agent:apply" });
    await moveAccount(db, {
      ...at,
      from: "creating",
      to: "needs_human",
      reason: "challenge",
      actor: "agent:apply",
    });
    const back = await moveAccount(db, {
      ...at,
      from: "needs_human",
      to: "none",
      reason: "no_account",
      actor: "user",
    });
    expect(back).toEqual({ ok: true, value: { status: "none" } });
  });
});

describe("the database's own guards on account moves (NS-322)", () => {
  // One real submission claim: an approved request for the seeded application, then the claim.
  const realClaim = async (): Promise<string> => {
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
    const claimed = await claimSubmission(db, {
      candidateId,
      applicationId,
      decisionId: outcome.value.decisionId,
      ats: "greenhouse",
      postingId: randomUUID(),
    });
    if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
    return claimed.value.submission.submissionId;
  };

  // Raw inserts that skip moveAccount, as any other code path would.
  const rawMove = async (over: Record<string, unknown>) => {
    const [tenant] = await db.select({ id: employerTenant.id }).from(employerTenant);
    return sqlState(
      db.insert(tenantAccountStatus).values({
        candidateId,
        tenantId: tenant?.id ?? "",
        fromStatus: "none",
        toStatus: "creating",
        reason: "started",
        actor: "agent:apply",
        changedAt: NOW,
        ...over,
      }),
    );
  };

  it("refuses the paul_owned reason on any move but Paul's own mark", async () => {
    await register();
    expect([
      await rawMove({ toStatus: "needs_human", reason: "paul_owned" }),
      await rawMove({
        fromStatus: "creating",
        toStatus: "needs_human",
        reason: "paul_owned",
        actor: "user",
      }),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("refuses none to needs_human with any other reason or actor", async () => {
    await register();
    expect([
      await rawMove({ toStatus: "needs_human", reason: "challenge", actor: "user" }),
      await rawMove({ toStatus: "needs_human", reason: "challenge" }),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("refuses a move to none on a tenant Paul ever marked his own", async () => {
    await markAccountPaulOwned(db, {
      candidateId,
      ...TENANT,
      accountEmail: "applicant@example.com",
    });
    expect(
      await rawMove({
        fromStatus: "needs_human",
        toStatus: "none",
        reason: "no_account",
        actor: "user",
      }),
    ).toBe(CHECK_VIOLATION);
  });

  it("refuses a raw start of an account beside Paul's own, from a status that isn't current", async () => {
    await markAccountPaulOwned(db, {
      candidateId,
      ...TENANT,
      accountEmail: "applicant@example.com",
    });
    expect([await rawMove({}), (await db.select().from(tenantAccountStatus)).length]).toEqual([
      CHECK_VIOLATION,
      1,
    ]);
  });

  it("refuses a second raw start, since the first one moved the tenant on", async () => {
    await register();
    expect([await rawMove({}), await rawMove({})]).toEqual([null, CHECK_VIOLATION]);
  });

  it("refuses a move the account rules don't allow, and an agent taking one out of needs_human", async () => {
    await register();
    const illegal = await rawMove({ toStatus: "active", reason: "created" });
    await rawMove({});
    await rawMove({ fromStatus: "creating", toStatus: "needs_human", reason: "challenge" });
    const agentOut = await rawMove({
      fromStatus: "needs_human",
      toStatus: "active",
      reason: "finished",
    });
    expect([illegal, agentOut]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("keeps a claim id to a real claim of the candidate's own, refused before the start", async () => {
    await register();
    expect(await rawMove({ claimId: randomUUID() })).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("stores the run's claim on the start, and refuses one on any other move", async () => {
    await register();
    const claimId = await realClaim();
    const at = { candidateId, tenantKey: TENANT.tenantKey };
    const started = await beginAccountCreation(db, { ...at, actor: "agent:apply", claimId });
    const [row] = await db
      .select({ claimId: tenantAccountStatus.claimId })
      .from(tenantAccountStatus);
    expect([
      started.ok,
      row?.claimId,
      await moveAccount(db, {
        ...at,
        from: "creating",
        to: "active",
        reason: "created",
        actor: "agent:apply",
        claimId,
      }),
      await rawMove({ fromStatus: "creating", toStatus: "active", reason: "created", claimId }),
    ]).toEqual([true, claimId, { ok: false, error: { kind: "InvalidClaim" } }, CHECK_VIOLATION]);
  });
});

describe("the account_create kill switch (NS-322, ADR-0039 item 9)", () => {
  it("can be paused", async () => {
    const r = await setKillSwitch(db, {
      candidateId,
      subsystem: "account_create",
      enabled: false,
      actor: "user",
      reason: "paused",
    });
    expect(r.ok).toBe(true);
  });
});

describe("the consent policy (ACC-008)", () => {
  it("is auto until Paul sets it, then the newest setting", async () => {
    expect(await readConsentPolicy(db, candidateId)).toBe("auto");
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    expect(await readConsentPolicy(db, candidateId)).toBe("ask_per_tenant");
    await setConsentPolicy(db, { candidateId, policy: "auto" });
    expect(await readConsentPolicy(db, candidateId)).toBe("auto");
  });
});

describe("setConsentPolicy's event (NS-198: the feed line)", () => {
  it("writes one consent.policy_set event as Paul's, with the policy only", async () => {
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    const rows = await events("consent.policy_set");
    expect(rows.map((e) => [e.actor, e.payload])).toEqual([["user", { policy: "ask_per_tenant" }]]);
  });
});

describe("recordConsent (ACC-008)", () => {
  it("keeps the notice's text, URL and hash, and an event with the hash only", async () => {
    await register();
    const r = await recordConsent(db, { candidateId, ...NOTICE });
    expect(r.ok).toBe(true);
    const [row] = await db.select().from(consentRecord);
    expect([row?.kind, row?.noticeUrl, row?.text, row?.textSha256.length]).toEqual([
      "privacy",
      NOTICE.noticeUrl,
      NOTICE.text,
      64,
    ]);
    const [e] = await events("consent.recorded");
    expect(e?.payload).toEqual({
      tenantKey: "workday:globex",
      kind: "privacy",
      textSha256: row?.textSha256,
    });
    expect(JSON.stringify([e?.payload, e?.reason])).not.toMatch(/Globex Candidate|example\.com/);
  });

  it("refuses to record an acceptance under ask_per_tenant, so nothing is accepted without Paul", async () => {
    await register();
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    const r = await recordConsent(db, { candidateId, ...NOTICE });
    expect(r).toEqual({ ok: false, error: { kind: "AskPaul" } });
    expect(await db.select().from(consentRecord)).toEqual([]);
  });

  it("refuses a marketing opt-in, and stores nothing", async () => {
    await register();
    const r = await recordConsent(db, { candidateId, ...NOTICE, kind: "marketing" });
    expect(r).toEqual({ ok: false, error: { kind: "MarketingRefused" } });
    expect(await db.select().from(consentRecord)).toEqual([]);
  });

  it("refuses a notice for a tenant that isn't registered", async () => {
    const r = await recordConsent(db, { candidateId, ...NOTICE, tenantKey: "workday:initech" });
    expect(r).toEqual({ ok: false, error: { kind: "NotFound" } });
  });

  it("the database refuses a hash that doesn't match the stored text", async () => {
    const reg = await register();
    if (!reg.ok) throw new Error("not registered");
    expect(
      await sqlState(
        db.insert(consentRecord).values({
          candidateId,
          tenantId: reg.value.tenantId,
          kind: "terms",
          noticeUrl: NOTICE.noticeUrl,
          textSha256: "0".repeat(64),
          text: NOTICE.text,
          acceptedAt: NOW,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe("listConsentRecords and readConsentText (NS-198)", () => {
  it("lists each accepted notice with its tenant, kind, link and time, never its text", async () => {
    await register();
    const r = await recordConsent(db, { candidateId, ...NOTICE });
    if (!r.ok) throw new Error(r.error.kind);
    const list = await listConsentRecords(db, candidateId);
    expect(list).toEqual([
      {
        recordId: r.value.recordId,
        tenantKey: "workday:globex",
        kind: "privacy",
        noticeUrl: NOTICE.noticeUrl,
        acceptedAt: NOW,
      },
    ]);
    expect(JSON.stringify(list)).not.toContain("Candidate Privacy Notice");
  });

  it("reads one notice's text for its candidate only", async () => {
    await register();
    const r = await recordConsent(db, { candidateId, ...NOTICE });
    if (!r.ok) throw new Error(r.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      await readConsentText(db, candidateId, r.value.recordId),
      await readConsentText(db, other, r.value.recordId),
      await readConsentText(db, candidateId, "not-an-id"),
      await listConsentRecords(db, other),
    ]).toEqual([NOTICE.text, null, null, []]);
  });
});

describe("the registry and consent tables", () => {
  it("can't be updated, deleted or truncated", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    await setConsentPolicy(db, { candidateId, policy: "auto" });
    await recordConsent(db, { candidateId, ...NOTICE });
    const states = [
      await sqlState(db.update(employerTenant).set({ accountEmail: "other@example.com" })),
      await sqlState(db.delete(employerTenant)),
      await sqlState(db.update(tenantAccountStatus).set({ toStatus: "active" })),
      await sqlState(db.delete(tenantAccountStatus)),
      await sqlState(db.update(consentPolicy).set({ policy: "ask_per_tenant" })),
      await sqlState(db.delete(consentRecord)),
      await sqlState(db.execute(sql`truncate consent_record`)),
      await sqlState(db.execute(sql`truncate tenant_account_status`)),
      await sqlState(db.execute(sql`truncate employer_tenant cascade`)),
      await sqlState(db.delete(consentPolicy)),
      await sqlState(db.execute(sql`truncate consent_policy`)),
      await sqlState(db.update(consentRecord).set({ kind: "terms" })),
    ];
    expect(states).toEqual(Array(12).fill(RESTRICT_VIOLATION));
  });
});

describe("beginAccountCreation's daily limit (ADR-0039 item 9, NS-322 slice 3c)", () => {
  const start = async (n: number) => {
    const tenantKey = `workday:tenant${n}`;
    await registerTenant(db, {
      candidateId,
      tenantKey,
      tenantUrl: `https://tenant${n}.wd1.example.com/careers`,
      accountEmail: TENANT.accountEmail,
    });
    return beginAccountCreation(db, { candidateId, tenantKey, actor: "agent:apply" });
  };

  it("starts MAX_NEW_TENANTS_PER_DAY accounts a day and refuses the next, writing nothing", async () => {
    const results = [];
    for (let n = 1; n <= MAX_NEW_TENANTS_PER_DAY + 1; n++) results.push(await start(n));
    const started = await db
      .select()
      .from(tenantAccountStatus)
      .where(eq(tenantAccountStatus.toStatus, "creating"));
    expect([results.map((r) => (r.ok ? r.value.status : r.error.kind)), started.length]).toEqual([
      ["creating", "creating", "creating", "DailyLimit"],
      3,
    ]);
  });

  it("starts again on the next UTC day", async () => {
    for (let n = 1; n <= MAX_NEW_TENANTS_PER_DAY; n++) await start(n);
    await setGateClock(db, new Date("2026-11-26T00:00:00Z"));
    const next = await start(9);
    expect(next.ok && next.value.status).toBe("creating");
  });

  // PGlite runs one transaction at a time, so these two starts run one after the other: this
  // checks the count holds at the last slot, not the advisory lock, which is reasoned about (the
  // count and the insert sit under it, held to commit) and not provable here.
  it("lets only the last slot through when two starts on different tenants arrive together", async () => {
    await start(1);
    await start(2);
    const raced = await Promise.all([start(3), start(4)]);
    expect(raced.map((r) => (r.ok ? r.value.status : r.error.kind)).sort()).toEqual([
      "DailyLimit",
      "creating",
    ]);
  });
});
