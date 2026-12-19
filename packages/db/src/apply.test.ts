import { createHash, randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadApplyLimits } from "./apply-config.js";
import { applySubmission, applySubmissionPress, submissionProof } from "./apply-schema.js";
import {
  CLAIM_STALE_AFTER_MS,
  type ClaimInput,
  claimSubmission,
  DEFAULT_DAILY_CAP,
  DEFAULT_MIN_GAP_MS,
  listHalfClosedClaims,
  listHalfFinishedClaims,
  listStaleClaims,
  recordNeedsHuman,
  recordSubmitPressed,
  recordSubmitted,
} from "./apply-write.js";
import { approvalDecision } from "./approval-schema.js";
import { decideApprovals, requestApproval, setApprovalPolicies } from "./approval-write.js";
import type { Db } from "./db.js";
import { application, domainEvent, job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

const RESTRICT_VIOLATION = "23001";
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const NOW = new Date("2026-11-25T12:00:00Z");
const after = (ms: number) => new Date(NOW.getTime() + ms);

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

async function setClock(at: Date): Promise<void> {
  await db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  await setClock(NOW);
});

afterEach(async () => {
  await close();
});

// A synthetic job, its application and an approved decision for it.
async function approvedApplication(): Promise<{ applicationId: string; decisionId: string }> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "awaiting_approval" })
    .returning();
  if (!a) throw new Error("no application");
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
  return { applicationId: a.id, decisionId: outcome.value.decisionId };
}

async function claimInput(overrides: Partial<ClaimInput> = {}): Promise<ClaimInput> {
  const { applicationId, decisionId } = await approvedApplication();
  return {
    candidateId,
    applicationId,
    decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
    ...overrides,
  };
}

async function claimOk(input: ClaimInput): Promise<string> {
  const result = await claimSubmission(db, input);
  if (!result.ok || !result.value.claimed) throw new Error("not claimed");
  return result.value.submission.submissionId;
}

const proof = {
  confirmationHtml: "<html><body>Thank you for applying.</body></html>",
  screenshotPng: new Uint8Array([137, 80, 78, 71]),
  fieldValues: { first_name: "Ada", question_1: "Yes" },
  resumeSha256: "a".repeat(64),
};

describe("claimSubmission's ATS (NS-173)", () => {
  it("claims a SmartRecruiters submission", async () => {
    const result = await claimSubmission(db, await claimInput({ ats: "smartrecruiters" }));
    expect(result.ok && result.value.claimed && result.value.submission.ats).toBe(
      "smartrecruiters",
    );
  });

  it("claims a generic submission under its job plus the apply URL's host and path (NS-316 slice 6)", async () => {
    const input = await claimInput({
      ats: "generic",
      postingId: "careers.example.com/jobs/42/apply",
    });
    const [app] = await db
      .select({ jobId: application.jobId })
      .from(application)
      .where(eq(application.id, input.applicationId));
    await claimOk(input);
    const [row] = await db
      .select({ ats: applySubmission.ats, requisition: applySubmission.requisitionKey })
      .from(applySubmission);
    expect(row).toEqual({
      ats: "generic",
      requisition: `generic:${app?.jobId}:careers.example.com/jobs/42/apply`,
    });
  });

  it("keeps two jobs that share one generic apply page apart", async () => {
    const target = "careers.example.com/apply";
    const first = await claimOk(await claimInput({ ats: "generic", postingId: target }));
    await recordNeedsHuman(db, candidateId, first, "no_confirmation");
    await setClock(after(10 * 60_000));
    const second = await claimSubmission(
      db,
      await claimInput({ ats: "generic", postingId: target }),
    );
    expect(second.ok && second.value.claimed).toBe(true);
  });

  it("still refuses an ATS the gateway has no adapter for, in the database", async () => {
    const input = await claimInput({ ats: "workday" as ClaimInput["ats"] });
    expect(await sqlState(claimSubmission(db, input))).toBe("23514");
  });
});

describe("claimSubmission", () => {
  it("claims an approved application as in progress", async () => {
    const result = await claimSubmission(db, await claimInput());
    expect(result.ok && result.value.claimed && result.value.submission.status).toBe("in_progress");
  });

  it("returns the first submission and claims nothing when called twice", async () => {
    const input = await claimInput();
    const first = await claimOk(input);
    const second = await claimSubmission(db, input);
    const rows = await db.select().from(applySubmission);
    expect([
      second.ok && !second.value.claimed && second.value.submission.submissionId,
      rows.length,
    ]).toEqual([first, 1]);
  });

  it("refuses a second application to the same requisition", async () => {
    const first = await claimInput({ postingId: "4001" });
    const id = await claimOk(first);
    await recordNeedsHuman(db, candidateId, id, "captcha");
    await setClock(after(10 * 60_000));
    const second = await claimSubmission(db, await claimInput({ postingId: "4001" }));
    expect(second).toEqual({ ok: false, error: { kind: "DuplicateRequisition" } });
  });

  it("refuses a second submission on an ATS while one is in progress", async () => {
    await claimOk(await claimInput());
    const second = await claimSubmission(db, await claimInput());
    expect(second).toEqual({ ok: false, error: { kind: "AtsBusy" } });
  });

  it("lets another ATS go while one is in progress", async () => {
    await claimOk(await claimInput());
    const other = await claimSubmission(db, await claimInput({ ats: "lever" }));
    expect(other.ok && other.value.claimed).toBe(true);
  });

  it("paces two submissions on the same ATS at least 90 seconds apart", async () => {
    const id = await claimOk(await claimInput());
    await recordSubmitted(db, candidateId, id, proof);
    await setClock(after(30_000));
    const second = await claimSubmission(db, await claimInput());
    expect(second).toEqual({ ok: false, error: { kind: "Paced", retryAt: after(90_000) } });
  });

  it("stops at the daily cap and says when it frees up", async () => {
    const limits = loadApplyLimits({ APPLY_DAILY_CAP: "2" });
    for (let i = 0; i < 2; i++) {
      await setClock(after(i * 60 * 60_000));
      const claimed = await claimSubmission(db, await claimInput(), limits);
      if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
      await recordSubmitted(db, candidateId, claimed.value.submission.submissionId, proof);
    }
    await setClock(after(3 * 60 * 60_000));
    const third = await claimSubmission(db, await claimInput(), limits);
    expect(third).toEqual({
      ok: false,
      error: { kind: "DailyCapReached", retryAt: after(24 * 60 * 60_000) },
    });
  });

  it("calls a repeated in-progress claim live before 15 minutes", async () => {
    const input = await claimInput();
    await claimOk(input);
    await setClock(after(CLAIM_STALE_AFTER_MS - 1_000));
    const again = await claimSubmission(db, input);
    expect(again.ok && !again.value.claimed && again.value.stale).toBe(false);
  });

  it("calls a repeated in-progress claim stale after 15 minutes", async () => {
    const input = await claimInput();
    await claimOk(input);
    await setClock(after(CLAIM_STALE_AFTER_MS));
    const again = await claimSubmission(db, input);
    expect(again.ok && !again.value.claimed && again.value.stale).toBe(true);
  });

  it("defaults to 25 a day and 90 seconds apart (APPLY-007)", () => {
    expect([DEFAULT_DAILY_CAP, DEFAULT_MIN_GAP_MS]).toEqual([25, 90_000]);
  });

  it("writes a claimed event with ids and the ATS only", async () => {
    const input = await claimInput();
    const id = await claimOk(input);
    const [event] = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.aggregate, `apply_submission:${id}`));
    expect([event?.type, event?.payload]).toEqual([
      "apply_submission.claimed",
      { applicationId: input.applicationId, decisionId: input.decisionId, ats: "greenhouse" },
    ]);
  });
});

describe("recordSubmitted", () => {
  it("stores the proof with its hashes and the database time", async () => {
    const id = await claimOk(await claimInput());
    await setClock(after(5_000));
    const result = await recordSubmitted(db, candidateId, id, proof);
    expect(
      result.ok && {
        status: result.value.submission.status,
        html: result.value.proof.confirmationHtml,
        png: [...result.value.proof.screenshotPng],
        fields: result.value.proof.fieldValues,
        resume: result.value.proof.resumeSha256,
        at: result.value.proof.capturedAt,
        htmlHash: result.value.proof.htmlSha256,
      },
    ).toEqual({
      status: "submitted",
      html: proof.confirmationHtml,
      png: [137, 80, 78, 71],
      fields: proof.fieldValues,
      resume: "a".repeat(64),
      at: after(5_000),
      htmlHash: createHash("sha256").update(proof.confirmationHtml).digest("hex"),
    });
  });

  it("names the visible confirmation as the proof on the submitted event, with ids only (NS-549)", async () => {
    const input = await claimInput();
    const id = await claimOk(input);
    await recordSubmitted(db, candidateId, id, proof);
    const [stored] = await db
      .select({ id: submissionProof.id })
      .from(submissionProof)
      .where(eq(submissionProof.submissionId, id));
    const [event] = await db
      .select()
      .from(domainEvent)
      .where(
        sql`${domainEvent.aggregate} = ${`apply_submission:${id}`} and ${domainEvent.type} = 'apply_submission.submitted'`,
      );
    expect(event?.payload).toEqual({
      applicationId: input.applicationId,
      ats: "greenhouse",
      proofId: stored?.id,
      proof: "dom",
    });
  });

  it("returns the stored proof to a repeated claim", async () => {
    const input = await claimInput();
    const id = await claimOk(input);
    await recordSubmitted(db, candidateId, id, proof);
    const again = await claimSubmission(db, input);
    expect(again.ok && !again.value.claimed && again.value.proof?.confirmationHtml).toBe(
      proof.confirmationHtml,
    );
  });

  it("refuses to finish a submission twice", async () => {
    const id = await claimOk(await claimInput());
    await recordSubmitted(db, candidateId, id, proof);
    expect(await recordNeedsHuman(db, candidateId, id, "driver_error")).toEqual({
      ok: false,
      error: { kind: "NotInProgress" },
    });
  });
});

describe("database guards", () => {
  it("refuses changing a finished submission", async () => {
    const id = await claimOk(await claimInput());
    await recordSubmitted(db, candidateId, id, proof);
    const state = await sqlState(
      db
        .update(applySubmission)
        .set({ status: "needs_human", reason: "captcha" })
        .where(eq(applySubmission.id, id)),
    );
    expect(state).toBe(RESTRICT_VIOLATION);
  });

  it("refuses deleting a submission", async () => {
    const id = await claimOk(await claimInput());
    expect(await sqlState(db.delete(applySubmission).where(eq(applySubmission.id, id)))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it("refuses changing a stored proof", async () => {
    const id = await claimOk(await claimInput());
    await recordSubmitted(db, candidateId, id, proof);
    expect(
      await sqlState(db.update(submissionProof).set({ confirmationHtml: "<p>edited</p>" })),
    ).toBe(RESTRICT_VIOLATION);
  });

  it("refuses a second in-progress row on one ATS even when written directly", async () => {
    const a = await claimInput();
    await claimOk(a);
    const b = await claimInput();
    const state = await sqlState(
      db.insert(applySubmission).values({
        candidateId,
        applicationId: b.applicationId,
        decisionId: b.decisionId,
        ats: "greenhouse",
        requisitionKey: "greenhouse:other",
        idempotencyKey: `application:${b.applicationId}:submit`,
        status: "in_progress",
        startedAt: NOW,
      }),
    );
    expect(state).toBe(UNIQUE_VIOLATION);
  });

  it("refuses a submission for another candidate's application (NS-177)", async () => {
    const other = await seedApplication(db, "awaiting_approval");
    const input = await claimInput({ applicationId: other.applicationId });
    expect(await sqlState(claimSubmission(db, input))).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe("listStaleClaims", () => {
  it("lists a claim in progress for 15 minutes", async () => {
    const id = await claimOk(await claimInput());
    await setClock(after(CLAIM_STALE_AFTER_MS));
    const stale = await listStaleClaims(db, candidateId);
    expect(stale.map((s) => [s.submissionId, s.status])).toEqual([[id, "in_progress"]]);
  });

  it("leaves out a claim in progress for less than 15 minutes", async () => {
    await claimOk(await claimInput());
    await setClock(after(CLAIM_STALE_AFTER_MS - 1_000));
    expect(await listStaleClaims(db, candidateId)).toEqual([]);
  });

  it("never lists a finished claim, however old", async () => {
    const id = await claimOk(await claimInput());
    await recordNeedsHuman(db, candidateId, id, "captcha");
    await setClock(after(2 * CLAIM_STALE_AFTER_MS));
    expect(await listStaleClaims(db, candidateId)).toEqual([]);
  });

  it("lists only the given candidate's claims", async () => {
    await claimOk(await claimInput());
    await setClock(after(CLAIM_STALE_AFTER_MS));
    const other = CandidateId.parse(randomUUID());
    expect(await listStaleClaims(db, other)).toEqual([]);
  });
});

describe("listHalfFinishedClaims (NS-376)", () => {
  // A claim whose run moved its application to submitting before the browser opened.
  // A second claim waits past the pacing gap and, while the first is live, uses another ATS.
  async function submittingClaim(
    overrides: Partial<ClaimInput> = {},
  ): Promise<{ id: string; applicationId: string }> {
    const input = await claimInput(overrides);
    const id = await claimOk(input);
    await move(
      input.applicationId,
      "awaiting_approval",
      "submitting",
      applyKey(input.applicationId, id),
    );
    return { id, applicationId: input.applicationId };
  }

  // The Apply Gateway's key for a submission's move to submitting (applyMoveKey).
  const applyKey = (applicationId: string, submissionId: string) =>
    `application:${applicationId}:apply:${submissionId}:submitting`;

  async function move(
    applicationId: string,
    from: "awaiting_approval" | "submitting" | "needs_human",
    to: "submitting" | "needs_human",
    idempotencyKey: string,
  ): Promise<void> {
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from,
      to,
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey,
    });
    if (!moved.ok) throw new Error(moved.error.kind);
  }

  it("lists a submitted claim under a rule's approval as sent automatically", async () => {
    await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "Strong matches",
          kind: "application_package",
          minFit: 85,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 100,
        },
      ],
    });
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok || !filed.value.outcome?.auto) throw new Error("not approved by the rule");
    const [decision] = await db
      .select({ id: approvalDecision.id })
      .from(approvalDecision)
      .where(eq(approvalDecision.decidedBy, "policy"));
    if (!decision) throw new Error("no policy decision");
    // Past the pacing gap the fixture's filing time leaves.
    await setClock(after(10 * 60_000));
    const id = await claimOk({
      candidateId,
      applicationId: fx.applicationId,
      decisionId: decision.id,
      ats: "greenhouse",
      postingId: randomUUID(),
    });
    await move(fx.applicationId, "awaiting_approval", "submitting", applyKey(fx.applicationId, id));
    await recordSubmitted(db, candidateId, id, proof);
    const half = await listHalfFinishedClaims(db, candidateId);
    expect(half.map((h) => [h.submission.submissionId, h.submittedVia])).toEqual([[id, "auto"]]);
  });

  it("leaves out an old stop once a later move took the application back to submitting", async () => {
    const { id, applicationId } = await submittingClaim();
    await recordNeedsHuman(db, candidateId, id, "captcha");
    await move(
      applicationId,
      "submitting",
      "needs_human",
      `application:${applicationId}:apply:${id}:needs_human`,
    );
    // A later resume (needs_human to submitting) under another key.
    await move(applicationId, "needs_human", "submitting", "test:resume");
    expect(await listHalfFinishedClaims(db, candidateId)).toEqual([]);
  });

  it("lists a submitted claim whose application is still at submitting, as Paul's approval", async () => {
    const { id } = await submittingClaim();
    await recordSubmitted(db, candidateId, id, proof);
    const half = await listHalfFinishedClaims(db, candidateId);
    expect(
      half.map((h) => [h.submission.submissionId, h.submission.status, h.submittedVia]),
    ).toEqual([[id, "submitted", "approved"]]);
  });

  it("lists a stop after the browser opened whose application is still at submitting", async () => {
    const { id } = await submittingClaim();
    await recordNeedsHuman(db, candidateId, id, "captcha", "https://careers.example.com/jobs/42");
    const half = await listHalfFinishedClaims(db, candidateId);
    expect(half[0]?.hasHandoff).toBe(true);
    expect(half.map((h) => [h.submission.submissionId, h.submission.reason])).toEqual([
      [id, "captcha"],
    ]);
  });

  it("leaves out outcome_unknown and status_conflict, which other paths own", async () => {
    const unknown = await submittingClaim();
    await recordNeedsHuman(db, candidateId, unknown.id, "outcome_unknown");
    await setClock(after(10 * 60_000));
    const conflict = await submittingClaim();
    await recordNeedsHuman(db, candidateId, conflict.id, "status_conflict");
    expect(await listHalfFinishedClaims(db, candidateId)).toEqual([]);
  });

  it("leaves out a claim still in progress and one whose application already moved", async () => {
    await submittingClaim();
    const moved = await submittingClaim({ ats: "lever" });
    await recordSubmitted(db, candidateId, moved.id, proof);
    await db
      .update(application)
      .set({ status: "submitted" })
      .where(eq(application.id, moved.applicationId));
    expect(await listHalfFinishedClaims(db, candidateId)).toEqual([]);
  });

  it("lists only the given candidate's claims", async () => {
    const { id } = await submittingClaim();
    await recordSubmitted(db, candidateId, id, proof);
    expect(await listHalfFinishedClaims(db, CandidateId.parse(randomUUID()))).toEqual([]);
  });
});

describe("listHalfClosedClaims (NS-177)", () => {
  it("lists a claim closed as outcome_unknown whose application never moved", async () => {
    const id = await claimOk(await claimInput());
    await recordNeedsHuman(db, candidateId, id, "outcome_unknown");
    const half = await listHalfClosedClaims(db, candidateId);
    expect(half.map((s) => [s.submissionId, s.reason])).toEqual([[id, "outcome_unknown"]]);
  });

  it("leaves out a claim whose application already reached needs_human", async () => {
    const input = await claimInput();
    const id = await claimOk(input);
    await recordNeedsHuman(db, candidateId, id, "outcome_unknown");
    await db
      .update(application)
      .set({ status: "needs_human" })
      .where(eq(application.id, input.applicationId));
    expect(await listHalfClosedClaims(db, candidateId)).toEqual([]);
  });

  it("leaves out a claim closed for another reason", async () => {
    const id = await claimOk(await claimInput());
    await recordNeedsHuman(db, candidateId, id, "captcha");
    expect(await listHalfClosedClaims(db, candidateId)).toEqual([]);
  });

  it("lists only the given candidate's claims", async () => {
    const id = await claimOk(await claimInput());
    await recordNeedsHuman(db, candidateId, id, "outcome_unknown");
    expect(await listHalfClosedClaims(db, CandidateId.parse(randomUUID()))).toEqual([]);
  });
});

describe("only submissions that pressed count toward pacing (NS-389)", () => {
  const limits = loadApplyLimits({ APPLY_DAILY_CAP: "2" });

  // One claim that ends as `reason`, pressed first or not; each a minute after NOW plus `minutes`.
  async function ended(
    minutes: number,
    reason: Parameters<typeof recordNeedsHuman>[3],
    pressed: boolean,
  ): Promise<string> {
    await setClock(after(minutes * 60_000));
    const claimed = await claimSubmission(db, await claimInput(), limits);
    if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
    const id = claimed.value.submission.submissionId;
    if (pressed) {
      const press = await recordSubmitPressed(db, candidateId, id);
      if (!press.ok) throw new Error(press.error.kind);
    }
    await recordNeedsHuman(db, candidateId, id, reason);
    return id;
  }

  it("lets a stop before the press use neither a daily slot nor the gap", async () => {
    await ended(0, "captcha", false);
    await ended(1, "form_changed", false);
    await ended(2, "unmapped_required", false);
    // Seconds after the last stop, past two of them on a cap of two: neither holds it back.
    await setClock(after(2 * 60_000 + 5_000));
    const next = await claimSubmission(db, await claimInput(), limits);
    expect(next.ok && next.value.claimed).toBe(true);
  });

  it("counts each submission by its own press: older pressed, newer unpressed stops", async () => {
    // One press, then two stops after it with none: the cap of two counts one, and the gap runs
    // from the press, not the newer stops. A press row read for the wrong submission would fail it.
    await ended(0, "no_confirmation", true);
    await ended(2, "captcha", false);
    await ended(3, "form_changed", false);
    await setClock(after(3 * 60_000 + 10_000));
    const next = await claimSubmission(db, await claimInput(), limits);
    expect(next.ok && next.value.claimed).toBe(true);
  });

  it("counts a submission that pressed toward the gap", async () => {
    await ended(0, "no_confirmation", true);
    await setClock(after(30_000));
    const next = await claimSubmission(db, await claimInput(), limits);
    expect(next).toEqual({ ok: false, error: { kind: "Paced", retryAt: after(90_000) } });
  });

  it("counts a crash after the press began, and a stale claim, toward the daily cap", async () => {
    await ended(0, "driver_error", true);
    await ended(10, "outcome_unknown", false);
    await setClock(after(20 * 60_000));
    const next = await claimSubmission(db, await claimInput(), limits);
    expect(next).toEqual({
      ok: false,
      error: { kind: "DailyCapReached", retryAt: after(24 * 60 * 60_000) },
    });
  });

  it("counts a claim still in progress on another ATS toward the daily cap: it may yet press", async () => {
    await ended(0, "no_confirmation", true);
    await setClock(after(10 * 60_000));
    const open = await claimSubmission(db, await claimInput({ ats: "lever" }), limits);
    expect(open.ok && open.value.claimed).toBe(true);
    await setClock(after(20 * 60_000));
    const next = await claimSubmission(db, await claimInput(), limits);
    expect(next.ok ? next.value : next.error.kind).toBe("DailyCapReached");
  });

  // 25 full approve, claim, press and end rounds: about 6 s on a busy CI runner, past the 5 s
  // default, so this one test gets 30 s, as run-read.test.ts does for its heavy tests.
  it("still holds the cap at 25 pressed tries by default", async () => {
    for (let i = 0; i < 25; i++) {
      await setClock(after(i * 2 * 60_000));
      const claimed = await claimSubmission(db, await claimInput());
      if (!claimed.ok || !claimed.value.claimed) throw new Error(`not claimed at ${i}`);
      const id = claimed.value.submission.submissionId;
      await recordSubmitPressed(db, candidateId, id);
      await recordNeedsHuman(db, candidateId, id, "no_confirmation");
    }
    await setClock(after(60 * 60_000));
    const next = await claimSubmission(db, await claimInput());
    expect(next.ok ? next.value : next.error.kind).toBe("DailyCapReached");
  }, 30_000);

  it("still refuses a second submission on an ATS while one is in progress, pressed or not", async () => {
    await claimOk(await claimInput());
    const second = await claimSubmission(db, await claimInput());
    expect(second).toEqual({ ok: false, error: { kind: "AtsBusy" } });
  });

  it("records a press once, only on the candidate's own claim still in progress", async () => {
    const id = await claimOk(await claimInput());
    const first = await recordSubmitPressed(db, candidateId, id);
    const again = await recordSubmitPressed(db, candidateId, id);
    const other = await recordSubmitPressed(db, CandidateId.parse(randomUUID()), id);
    await recordNeedsHuman(db, candidateId, id, "no_confirmation");
    const ended = await recordSubmitPressed(db, candidateId, id);
    expect([first, again, other, ended]).toEqual([
      { ok: true, value: { replayed: false } },
      { ok: true, value: { replayed: true } },
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotInProgress" } },
    ]);
  });

  it("never lets a press be changed or removed", async () => {
    const id = await claimOk(await claimInput());
    await recordSubmitPressed(db, candidateId, id);
    const update = db
      .update(applySubmissionPress)
      .set({ pressedAt: NOW })
      .where(eq(applySubmissionPress.submissionId, id));
    const remove = db.delete(applySubmissionPress).where(eq(applySubmissionPress.submissionId, id));
    expect([await sqlState(update), await sqlState(remove)]).toEqual([
      RESTRICT_VIOLATION,
      RESTRICT_VIOLATION,
    ]);
  });
});

it("keeps an Oracle sign-in attempt separate from the actual submit marker", async () => {
  const { applySubmissionPress, applyAccountPress } = await import("./apply-schema.js");
  const id = await claimOk(await claimInput());
  await recordSubmitPressed(db, candidateId, id, "account");
  expect(await db.select().from(applyAccountPress)).toHaveLength(1);
  expect(await db.select().from(applySubmissionPress)).toHaveLength(0);
  await recordSubmitPressed(db, candidateId, id);
  expect(await db.select().from(applySubmissionPress)).toHaveLength(1);
});
