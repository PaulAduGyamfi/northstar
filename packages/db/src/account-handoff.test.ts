import { randomBytes, randomUUID } from "node:crypto";
import { ApplicationId, CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountRequeueKey, finishAccountHandoff } from "./account-handoff-write.js";
import { applySubmission } from "./apply-schema.js";
import { claimSubmission, recordNeedsHuman } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { resolveHandoff } from "./handoff-write.js";
import { application, domainEvent } from "./schema.js";
import {
  beginAccountCreation,
  moveAccount,
  readAccountTenant,
  registerTenant,
} from "./tenant-write.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";
import { storeSealedSecret } from "./vault-write.js";

// Paul's "I'm done" on an account step's handoff (NS-322 slice 3d-2c, ADR-0039 item 7) on PGlite.
// Synthetic tenants, example.com addresses and random stand-in sealed bytes.

const NOW = new Date("2026-11-25T12:00:00Z");
const TENANT = "workday:acme";
const EMAIL = "applicant@example.com";
const APPLY_URL = "https://acme.wd1.myworkdayjobs.com/External/job/Remote/Engineer_R1";
const SHA = "e".repeat(64);
const UNIQUE_VIOLATION = "23505";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  round = 0;
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
  await registerTenant(db, {
    candidateId,
    tenantKey: TENANT,
    tenantUrl: "https://acme.wd1.myworkdayjobs.com/",
    accountEmail: EMAIL,
  });
});

afterEach(async () => {
  await close();
});

const storePassword = () =>
  storeSealedSecret(db, {
    candidateId,
    tenantKey: TENANT,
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

const POSTING = "job-1:acme.wd1.myworkdayjobs.com/External/job/Remote/Engineer_R1";

// An approved generic package naming the tenant, past its undo window; its decision id.
// Each round starts 10 minutes after the last, past the claims' pacing gap.
let round = 0;
// The newest approval's decision id.
let lastDecision = "";
async function approvedDecision(): Promise<string> {
  const start = new Date(NOW.getTime() + round * 10 * 60_000);
  round += 1;
  await setGateClock(db, start);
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
  await db.insert(genericApplicationPackage).values({
    candidateId,
    requestId: requested.value.requestId,
    applicationId,
    contentSha256: SHA,
    package: {
      ats: "generic",
      account: { tenantKey: TENANT, mode: "create", email: EMAIL, noticeSha256: null },
    } as never,
  });
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, new Date(start.getTime() + UNDO_WINDOW_MS));
  lastDecision = outcome.value.decisionId;
  return outcome.value.decisionId;
}

// A claim for the one posting under a fresh approval.
const claimPosting = async () =>
  claimSubmission(db, {
    candidateId,
    applicationId,
    decisionId: await approvedDecision(),
    ats: "greenhouse",
    postingId: POSTING,
  });

// An approved package, a claim under it whose run started the account, and that run's stop at
// `stage`. Returns the handoff's id.
async function stoppedRun(stage: "account" | "form" = "account"): Promise<string> {
  const claimed = await claimPosting();
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  const claimId = claimed.value.submission.submissionId;
  await beginAccountCreation(db, { candidateId, tenantKey: TENANT, actor: "agent:apply", claimId });
  const reason = stage === "account" ? "account" : "captcha";
  const stopped = await recordNeedsHuman(
    db,
    candidateId,
    claimId,
    reason,
    APPLY_URL,
    undefined,
    stage,
  );
  if (!stopped.ok) throw new Error(stopped.error.kind);
  const [h] = await db
    .select({ id: applyHandoff.id })
    .from(applyHandoff)
    .where(eq(applyHandoff.submissionId, claimId));
  if (!h) throw new Error("no handoff");
  return h.id;
}

const finish = (handoffId: string) => finishAccountHandoff(db, { candidateId, handoffId });
const statusNow = async () => (await db.select({ s: application.status }).from(application))[0]?.s;
const requeues = (handoffId: string) =>
  db
    .select({ payload: domainEvent.payload, actor: domainEvent.actor })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.idempotencyKey, accountRequeueKey(applicationId, handoffId)),
      ),
    );

describe("finishAccountHandoff", () => {
  it("marks the account active, closes the handoff as account_ready and sends the application back to be prepared, by Paul", async () => {
    await storePassword();
    const handoffId = await stoppedRun();
    const result = await finish(handoffId);
    const [done] = await db
      .select({ outcome: applyHandoffDone.outcome })
      .from(applyHandoffDone)
      .where(eq(applyHandoffDone.handoffId, handoffId));
    const [requeue] = await requeues(handoffId);
    expect([
      result,
      (await readAccountTenant(db, candidateId, TENANT))?.status,
      done?.outcome,
      await statusNow(),
      requeue?.actor,
      (requeue?.payload as { reasonCode?: string } | undefined)?.reasonCode,
    ]).toEqual([
      { ok: true, value: { applicationId, replayed: false } },
      "active",
      "account_ready",
      "queued",
      "user",
      "account_ready",
    ]);
  });

  it("is safe to repeat: a second click replays the move and writes nothing new", async () => {
    await storePassword();
    const handoffId = await stoppedRun();
    await finish(handoffId);
    const again = await finish(handoffId);
    expect([again, (await requeues(handoffId)).length]).toEqual([
      { ok: true, value: { applicationId, replayed: true } },
      1,
    ]);
  });

  it("only replays on a repeat, leaving an account the next round changed as it is", async () => {
    await storePassword();
    const handoffId = await stoppedRun();
    await finish(handoffId);
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT,
      from: "active",
      to: "locked",
      reason: "wrong_password",
      actor: "agent:apply",
    });
    expect([
      await finish(handoffId),
      (await readAccountTenant(db, candidateId, TENANT))?.status,
    ]).toEqual([{ ok: true, value: { applicationId, replayed: true } }, "locked"]);
  });

  it("refuses a form's handoff, which may already have sent the application, and moves nothing", async () => {
    await storePassword();
    const handoffId = await stoppedRun("form");
    expect([await finish(handoffId), await statusNow()]).toEqual([
      { ok: false, error: { kind: "NotAccountStage" } },
      "needs_human",
    ]);
  });

  it("refuses when no password was sealed, leaving the account and application as they were", async () => {
    const handoffId = await stoppedRun();
    expect([
      await finish(handoffId),
      (await readAccountTenant(db, candidateId, TENANT))?.status,
      await statusNow(),
    ]).toEqual([{ ok: false, error: { kind: "NoPassword" } }, "creating", "needs_human"]);
  });

  it("refuses a handoff Paul already closed another way", async () => {
    await storePassword();
    const handoffId = await stoppedRun();
    await resolveHandoff(db, { candidateId, handoffId, outcome: "gave_up" });
    expect(await finish(handoffId)).toEqual({ ok: false, error: { kind: "AlreadyResolved" } });
  });

  it("refuses once the application no longer waits on Paul, closing nothing", async () => {
    await storePassword();
    const handoffId = await stoppedRun();
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "needs_human",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    const done = await db.select().from(applyHandoffDone);
    expect([
      await finish(handoffId),
      done,
      (await readAccountTenant(db, candidateId, TENANT))?.status,
    ]).toEqual([{ ok: false, error: { kind: "NotNeedsHuman" } }, [], "creating"]);
  });

  it("refuses an unknown handoff id", async () => {
    expect(await finish(randomUUID())).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("the requisition after an account handoff", () => {
  it("lets the next round claim the posting once Paul finished the account step", async () => {
    await storePassword();
    await finishAccountHandoff(db, { candidateId, handoffId: await stoppedRun() });
    const next = await claimPosting();
    expect(next.ok && next.value.claimed).toBe(true);
  });

  it("never claims again under the spent round's own approval", async () => {
    await storePassword();
    await finishAccountHandoff(db, { candidateId, handoffId: await stoppedRun() });
    const spent = lastDecision;
    const again = await claimSubmission(db, {
      candidateId,
      applicationId,
      decisionId: spent,
      ats: "greenhouse",
      postingId: POSTING,
    });
    expect(again.ok && [again.value.claimed, again.value.submission.decisionId]).toEqual([
      false,
      spent,
    ]);
  });

  it("replays the earlier claim after a stop on the form, never a second one", async () => {
    await stoppedRun("form");
    const again = await claimPosting();
    expect(again.ok && [again.value.claimed, again.value.submission.status]).toEqual([
      false,
      "needs_human",
    ]);
  });

  it("replays the earlier claim while the account handoff is still open", async () => {
    await stoppedRun();
    const again = await claimPosting();
    expect(again.ok && [again.value.claimed, again.value.submission.status]).toEqual([
      false,
      "needs_human",
    ]);
  });
});

describe("the database's one submission per application", () => {
  // A raw second row for the application, past every check in code.
  const insertSecond = async () => {
    const decisionId = await approvedDecision();
    const state = await sqlState(
      db.insert(applySubmission).values({
        candidateId,
        applicationId,
        decisionId,
        ats: "greenhouse",
        requisitionKey: `greenhouse:raw-${randomUUID()}`,
        idempotencyKey: `raw:${randomUUID()}`,
        status: "in_progress",
        startedAt: NOW,
      }),
    );
    return state ?? "stored";
  };

  it("refuses a second row while the first is a stop on the form", async () => {
    await stoppedRun("form");
    expect(await insertSecond()).toBe(UNIQUE_VIOLATION);
  });

  it("lets a second row in once the first is an account stop Paul finished", async () => {
    await storePassword();
    await finishAccountHandoff(db, { candidateId, handoffId: await stoppedRun() });
    expect(await insertSecond()).toBe("stored");
  });
});

describe("the move back from needs_human to queued", () => {
  it("is refused without Paul's account_ready reason, by anyone", async () => {
    const move = (actor: string, reasonCode?: "account_ready" | "prepare_again") =>
      transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(applicationId),
        from: "needs_human",
        to: "queued",
        actor,
        reason: "",
        inputsSummary: "",
        links: [],
        ...(reasonCode === undefined ? {} : { reasonCode }),
        idempotencyKey: randomUUID(),
      });
    const results = [
      await move("user"),
      await move("user", "prepare_again"),
      await move("system", "account_ready"),
    ];
    expect([results.map((r) => (r.ok ? "moved" : r.error.kind)), await statusNow()]).toEqual([
      ["NotAccountReady", "NotAccountReady", "NotAccountReady"],
      "needs_human",
    ]);
  });

  it("is refused to Paul's account_ready when its key names no finished account handoff", async () => {
    await storePassword();
    const formHandoff = await stoppedRun("form");
    const move = (key: string) =>
      transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(applicationId),
        from: "needs_human",
        to: "queued",
        actor: "user",
        reason: "",
        inputsSummary: "",
        links: [],
        reasonCode: "account_ready",
        idempotencyKey: key,
      });
    const results = [
      await move(randomUUID()),
      await move(accountRequeueKey(applicationId, randomUUID())),
      await move(accountRequeueKey(applicationId, formHandoff)),
    ];
    expect([results.map((r) => (r.ok ? "moved" : r.error.kind)), await statusNow()]).toEqual([
      ["NotAccountReady", "NotAccountReady", "NotAccountReady"],
      "needs_human",
    ]);
  });
});
