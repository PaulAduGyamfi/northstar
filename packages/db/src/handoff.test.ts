import { randomUUID } from "node:crypto";
import { CandidateId, CHECK_REASONS } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimSubmission,
  recordDiagnostic,
  recordNeedsHuman,
  recordSubmitPressed,
} from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import { readCheckStopRows } from "./check-time-read.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import {
  CHALLENGE_REASONS,
  listOpenHandoffs,
  readApplicationStops,
  readHandoffMissingFields,
  recordHandoffPrefill,
  resolveHandoff,
} from "./handoff-write.js";
import { saveJobForm } from "./job-form-write.js";
import { application, domainEvent, job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Human handoffs (NS-121) on the real write paths, PGlite. Synthetic jobs and example.com links.
const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const NOW = new Date("2026-11-25T12:00:00Z");
const APPLY_URL = "https://boards.greenhouse.io/globex/jobs/123";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${NOW.toISOString()}, false)`);
});

afterEach(async () => {
  await close();
});

// A claimed, in-progress submission for a synthetic approved application.
async function inProgress(): Promise<{
  submissionId: string;
  applicationId: string;
  jobId: string;
}> {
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
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId: a.id,
    decisionId: outcome.value.decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claimed.ok || !("claimed" in claimed.value)) throw new Error("not claimed");
  return {
    submissionId: claimed.value.submission.submissionId,
    applicationId: a.id,
    jobId: j.id,
  };
}

describe("recordNeedsHuman with an apply URL", () => {
  it("stores a handoff for a challenge, in the same step as needs_human", async () => {
    const { submissionId, applicationId } = await inProgress();
    const r = await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    expect(r.ok).toBe(true);
    const open = await listOpenHandoffs(db, candidateId);
    expect(open.map((h) => [h.submissionId, h.applicationId, h.ats, h.reason, h.applyUrl])).toEqual(
      [[submissionId, applicationId, "greenhouse", "captcha", APPLY_URL]],
    );
  });

  it("writes a handoff.opened event that carries no URL", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "login", APPLY_URL);
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "handoff.opened"));
    expect(events.map((e) => e.payload)).toEqual([
      expect.objectContaining({ submissionId, ats: "greenhouse", reason: "login" }),
    ]);
    expect(JSON.stringify(events.map((e) => [e.payload, e.reason]))).not.toContain("greenhouse.io");
  });

  it("stores no handoff for a status conflict, where nothing was tried", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "status_conflict", APPLY_URL);
    expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
  });

  // NS-383: every stop after the browser was reached leaves the application waiting for Paul, so
  // each opens a card he can mark sent.
  it.each(["form_changed", "no_confirmation", "driver_error", "outcome_unknown"] as const)(
    "stores a handoff for %s with the apply URL",
    async (reason) => {
      const { submissionId } = await inProgress();
      await recordNeedsHuman(db, candidateId, submissionId, reason, APPLY_URL);
      const open = await listOpenHandoffs(db, candidateId);
      expect(open.map((h) => [h.submissionId, h.reason, h.applyUrl])).toEqual([
        [submissionId, reason, APPLY_URL],
      ]);
    },
  );

  // The wording sweep (2026-12-10): a stop the sweep closed before any press can't have sent it.
  it("says whether submit was pressed, from the submission's press row", async () => {
    // A driver error before any press leaves the ATS lane free (NS-389), so the next claim goes on.
    const before = await inProgress();
    await recordNeedsHuman(db, candidateId, before.submissionId, "driver_error", APPLY_URL);
    const after = await inProgress();
    const pressed = await recordSubmitPressed(db, candidateId, after.submissionId);
    if (!pressed.ok) throw new Error("not pressed");
    await recordNeedsHuman(db, candidateId, after.submissionId, "outcome_unknown", APPLY_URL);
    // Both open at the same clock time, so their order isn't fixed: compare by submission.
    const open = await listOpenHandoffs(db, candidateId);
    expect(new Map(open.map((h) => [h.submissionId, h.pressed]))).toEqual(
      new Map([
        [before.submissionId, false],
        [after.submissionId, true],
      ]),
    );
  });

  it("stores no handoff without an apply URL when no package is stored", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha");
    expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
  });

  it.each([
    ["isn't https", "javascript:alert(1)"],
    ["is over 2048 characters", `https://boards.greenhouse.io/x/jobs/1?q=${"a".repeat(3000)}`],
  ])("still records needs_human, with no handoff, for a link that %s", async (_why, bad) => {
    const { submissionId } = await inProgress();
    const r = await recordNeedsHuman(db, candidateId, submissionId, "captcha", bad);
    expect(r.ok).toBe(true);
    expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
  });

  it.each([
    ["an upper-case scheme and host", "HTTPS://Boards.Greenhouse.io/globex/jobs/123", APPLY_URL],
    ["a space", `${APPLY_URL}?a=b c`, `${APPLY_URL}?a=b%20c`],
  ])("stores a link with %s in its normal form", async (_what, given, stored) => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", given);
    const [h] = await listOpenHandoffs(db, candidateId);
    expect(h?.applyUrl).toBe(stored);
  });

  it("the database refuses a link that isn't https", async () => {
    const { submissionId } = await inProgress();
    const state = await sqlState(
      db
        .insert(applyHandoff)
        .values({ candidateId, submissionId, applyUrl: "javascript:alert(1)", createdAt: NOW }),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });
});

describe("a stale claim swept closed with no apply URL (NS-383)", () => {
  // A package filed through requestPackageApproval and approved, then claimed: the sweep closes
  // the claim from the ledger alone, so the URL comes from the stored package.
  async function claimedWithPackage(): Promise<{ submissionId: string; applyUrl: string }> {
    const fixture = await packageFixture(db, candidateId, { now: NOW });
    const filed = await fixture.file();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const outcome = decided.ok ? decided.value[0]?.result : undefined;
    if (!outcome?.ok) throw new Error("not approved");
    const claimed = await claimSubmission(db, {
      candidateId,
      applicationId: fixture.applicationId,
      decisionId: outcome.value.decisionId,
      // The fixture sent a Greenhouse form a moment ago, so this claim takes another site to
      // stay clear of the 90-second gap; the URL comes from the decision, not the site.
      ats: "lever",
      postingId: randomUUID(),
    });
    if (!claimed.ok || !("claimed" in claimed.value)) throw new Error("not claimed");
    return {
      submissionId: claimed.value.submission.submissionId,
      applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
    };
  }

  it("opens the handoff at the approved package's apply URL", async () => {
    const { submissionId, applyUrl } = await claimedWithPackage();
    await recordNeedsHuman(db, candidateId, submissionId, "outcome_unknown");
    const open = await listOpenHandoffs(db, candidateId);
    expect(open.map((h) => [h.submissionId, h.reason, h.applyUrl])).toEqual([
      [submissionId, "outcome_unknown", applyUrl],
    ]);
  });

  it("uses the caller's URL over the stored one when both exist", async () => {
    const { submissionId } = await claimedWithPackage();
    await recordNeedsHuman(db, candidateId, submissionId, "driver_error", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    expect(h?.applyUrl).toBe(APPLY_URL);
  });

  it("opens it at a general filler package's apply URL when that is the stored one", async () => {
    const [j] = await db
      .insert(job)
      .values({ candidateId, companyId, title: "Engineer", url: "https://jobs.example.com/g" })
      .returning();
    const [a] = await db
      .insert(application)
      .values({ candidateId, jobId: j?.id ?? "", status: "awaiting_approval" })
      .returning();
    const sha = "a".repeat(64);
    const requested = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "agent:apply",
      idempotencyKey: randomUUID(),
    });
    if (!requested.ok) throw new Error(requested.error.kind);
    // Only the columns the lookup reads: the row sits behind the request it pins.
    const genericUrl = "https://careers.example.com/apply/7";
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: requested.value.requestId,
      applicationId: a?.id ?? "",
      contentSha256: sha,
      package: { ats: "generic", applyUrl: genericUrl } as never,
    });
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requested.value.requestId],
      decision: "approve",
    });
    const outcome = decided.ok ? decided.value[0]?.result : undefined;
    if (!outcome?.ok) throw new Error("not approved");
    const claimed = await claimSubmission(db, {
      candidateId,
      applicationId: a?.id ?? "",
      decisionId: outcome.value.decisionId,
      ats: "ashby",
      postingId: randomUUID(),
    });
    if (!claimed.ok || !("claimed" in claimed.value)) throw new Error("not claimed");
    const submissionId = claimed.value.submission.submissionId;
    await recordNeedsHuman(db, candidateId, submissionId, "outcome_unknown");
    const [h] = await listOpenHandoffs(db, candidateId);
    expect([h?.submissionId, h?.applyUrl]).toEqual([submissionId, genericUrl]);
  });

  it("opens no handoff when the stored URL is one the table would refuse", async () => {
    const [j] = await db
      .insert(job)
      .values({ candidateId, companyId, title: "Engineer", url: "https://jobs.example.com/h" })
      .returning();
    const [a] = await db
      .insert(application)
      .values({ candidateId, jobId: j?.id ?? "", status: "awaiting_approval" })
      .returning();
    const sha = "b".repeat(64);
    const requested = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "agent:apply",
      idempotencyKey: randomUUID(),
    });
    if (!requested.ok) throw new Error(requested.error.kind);
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: requested.value.requestId,
      applicationId: a?.id ?? "",
      contentSha256: sha,
      package: { ats: "generic", applyUrl: "http://careers.example.com/apply" } as never,
    });
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requested.value.requestId],
      decision: "approve",
    });
    const outcome = decided.ok ? decided.value[0]?.result : undefined;
    if (!outcome?.ok) throw new Error("not approved");
    const claimed = await claimSubmission(db, {
      candidateId,
      applicationId: a?.id ?? "",
      decisionId: outcome.value.decisionId,
      ats: "ashby",
      postingId: randomUUID(),
    });
    if (!claimed.ok || !("claimed" in claimed.value)) throw new Error("not claimed");
    const r = await recordNeedsHuman(
      db,
      candidateId,
      claimed.value.submission.submissionId,
      "outcome_unknown",
    );
    expect([r.ok, await listOpenHandoffs(db, candidateId)]).toEqual([true, []]);
  });

  it("opens no handoff for status_conflict even with a stored package", async () => {
    const { submissionId } = await claimedWithPackage();
    await recordNeedsHuman(db, candidateId, submissionId, "status_conflict");
    expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
  });
});

describe("resolveHandoff", () => {
  it("closes a handoff with Paul's outcome, so it is no longer open", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    // The gateway moves the application to needs_human right after recordNeedsHuman.
    await db
      .update(application)
      .set({ status: "needs_human" })
      .where(eq(application.id, applicationId));
    const r = await resolveHandoff(db, {
      candidateId,
      handoffId: h.handoffId,
      outcome: "submitted",
    });
    expect(r).toEqual({
      ok: true,
      value: { applicationId, outcome: "submitted", replayed: false },
    });
    expect(await listOpenHandoffs(db, candidateId)).toEqual([]);
  });

  it("resolving twice keeps the first outcome and writes nothing more", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "mfa", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    await resolveHandoff(db, { candidateId, handoffId: h.handoffId, outcome: "gave_up" });
    const again = await resolveHandoff(db, {
      candidateId,
      handoffId: h.handoffId,
      outcome: "submitted",
    });
    expect(again.ok && again.value).toMatchObject({ outcome: "gave_up", replayed: true });
    expect(await db.select().from(applyHandoffDone)).toHaveLength(1);
    const resolved = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "handoff.resolved"));
    expect(resolved).toHaveLength(1);
  });

  it("refuses 'submitted' once the application has left needs_human, and stores nothing", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    await db
      .update(application)
      .set({ status: "withdrawn" })
      .where(eq(application.id, applicationId));
    const r = await resolveHandoff(db, {
      candidateId,
      handoffId: h.handoffId,
      outcome: "submitted",
    });
    expect(r).toEqual({ ok: false, error: { kind: "NotNeedsHuman" } });
    expect(await listOpenHandoffs(db, candidateId)).toHaveLength(1);
  });

  it("refuses another candidate's handoff as not found", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    const other = CandidateId.parse(randomUUID());
    const r = await resolveHandoff(db, {
      candidateId: other,
      handoffId: h.handoffId,
      outcome: "gave_up",
    });
    expect(r).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("the handoff tables", () => {
  it("can't be updated or deleted", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    expect(
      await sqlState(db.update(applyHandoff).set({ applyUrl: "https://example.com/other" })),
    ).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.delete(applyHandoff))).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`truncate apply_handoff cascade`))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it("an outcome can't be updated, deleted or truncated", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    await resolveHandoff(db, { candidateId, handoffId: h.handoffId, outcome: "gave_up" });
    expect(await sqlState(db.update(applyHandoffDone).set({ outcome: "submitted" }))).toBe(
      RESTRICT_VIOLATION,
    );
    expect(await sqlState(db.delete(applyHandoffDone))).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`truncate apply_handoff_done`))).toBe(RESTRICT_VIOLATION);
  });
});

// NS-192 slice 3: the extension was handed a package to pre-fill.
describe("recordHandoffPrefill", () => {
  // A grant key's shape (16 hex characters), built rather than written out, so secret scanners
  // don't read a test value as a key.
  const SAMPLE_GRANT = "a1".repeat(8);
  // An open handoff for a synthetic submission stopped at a CAPTCHA.
  async function openOne(): Promise<{ handoffId: string; applicationId: string }> {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL);
    const [h] = await listOpenHandoffs(db, candidateId);
    if (!h) throw new Error("no handoff");
    return { handoffId: h.handoffId, applicationId };
  }
  const prefilledEvents = () =>
    db
      .select({
        actor: domainEvent.actor,
        reason: domainEvent.reason,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(eq(domainEvent.type, "handoff.prefilled"));

  it("writes a one-click fill as the extension's, never Paul's (NS-522)", async () => {
    const { handoffId, applicationId } = await openOne();
    await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
      via: "match",
    });
    expect(await prefilledEvents()).toEqual([
      {
        actor: "agent:extension",
        reason: "The extension pre-filled the form on the company's job site for you to finish",
        payload: { applicationId, ats: "greenhouse", fieldCount: 3, method: "match" },
      },
    ]);
  });

  it("records the served files by role, hash and size only (NS-523)", async () => {
    const { handoffId, applicationId } = await openOne();
    const files = [
      { role: "resume" as const, sha256: "b".repeat(64), byteSize: 2048 },
      { role: "cover_letter" as const, sha256: "c".repeat(64), byteSize: 1024 },
    ];
    await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
      via: "match",
      files,
    });
    expect((await prefilledEvents()).map((e) => e.payload)).toEqual([
      { applicationId, ats: "greenhouse", fieldCount: 3, method: "match", files },
    ]);
  });

  it("refuses two files of one role, and writes nothing (NS-523)", async () => {
    const { handoffId, applicationId } = await openOne();
    const resume = { role: "resume" as const, sha256: "b".repeat(64), byteSize: 2048 };
    const r = await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
      via: "match",
      files: [resume, { ...resume, sha256: "d".repeat(64) }],
    });
    expect({ r, events: await prefilledEvents() }).toEqual({
      r: { ok: false, error: { kind: "InvalidInput" } },
      events: [],
    });
  });

  it("writes handoff.prefilled by Paul with ids, the ATS and a count, and no value", async () => {
    const { handoffId, applicationId } = await openOne();
    const r = await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
    });
    expect(r).toEqual({ ok: true, value: { recorded: true } });
    expect(await prefilledEvents()).toEqual([
      {
        actor: "user",
        reason: "Pre-filled the form on the company's job site for you to finish",
        payload: { applicationId, ats: "greenhouse", fieldCount: 3 },
      },
    ]);
  });

  it("records a general filler handoff's fill under the ats generic (NS-411)", async () => {
    const { handoffId, applicationId } = await openOne();
    await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "generic",
      fieldCount: 4,
      grantKey: SAMPLE_GRANT,
    });
    expect((await prefilledEvents()).map((e) => e.payload)).toEqual([
      { applicationId, ats: "generic", fieldCount: 4 },
    ]);
  });

  it("stores one event for the same grant, and another for a new grant", async () => {
    const { handoffId, applicationId } = await openOne();
    const record = (grantKey: string) =>
      recordHandoffPrefill(db, {
        candidateId,
        handoffId,
        applicationId,
        ats: "greenhouse",
        fieldCount: 3,
        grantKey,
      });
    await record(SAMPLE_GRANT);
    await record(SAMPLE_GRANT);
    await record("b2".repeat(8));
    expect(await prefilledEvents()).toHaveLength(2);
  });

  it("refuses another candidate's handoff as not found, and stores nothing", async () => {
    const { handoffId, applicationId } = await openOne();
    const r = await recordHandoffPrefill(db, {
      candidateId: CandidateId.parse(randomUUID()),
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
    });
    expect([r, await prefilledEvents()]).toEqual([{ ok: false, error: { kind: "NotFound" } }, []]);
  });

  it("refuses an application that isn't the handoff's own, and stores nothing", async () => {
    const { handoffId } = await openOne();
    const r = await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId: randomUUID(),
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: SAMPLE_GRANT,
    });
    expect([r, await prefilledEvents()]).toEqual([{ ok: false, error: { kind: "NotFound" } }, []]);
  });

  it.each([-1, 2.5, 201])("refuses a field count of %s, and stores nothing", async (fieldCount) => {
    const { handoffId, applicationId } = await openOne();
    const r = await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount,
      grantKey: SAMPLE_GRANT,
    });
    expect([r, await prefilledEvents()]).toEqual([
      { ok: false, error: { kind: "InvalidInput" } },
      [],
    ]);
  });

  it("refuses a grant key that isn't 16 hex characters, and stores nothing", async () => {
    const { handoffId, applicationId } = await openOne();
    const r = await recordHandoffPrefill(db, {
      candidateId,
      handoffId,
      applicationId,
      ats: "greenhouse",
      fieldCount: 3,
      grantKey: "not-a-grant-key!",
    });
    expect([r, await prefilledEvents()]).toEqual([
      { ok: false, error: { kind: "InvalidInput" } },
      [],
    ]);
  });
});

describe("required fields the package didn't fill (NS-361)", () => {
  const question = (fieldName: string, label: string) => ({
    fieldName,
    label,
    required: true,
    kind: "text" as const,
    choices: null,
    group: 0,
  });

  it("opens a handoff for unmapped_required with an apply URL", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, [
      "question_1",
    ]);
    const open = await listOpenHandoffs(db, candidateId);
    expect(open.map((h) => [h.submissionId, h.reason])).toEqual([
      [submissionId, "unmapped_required"],
    ]);
  });

  it("keeps the missing names on the needs_human event, bounded and without control characters", async () => {
    const { submissionId } = await inProgress();
    const many = Array.from({ length: 25 }, (_, i) => `question_${i}`);
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, [
      "bad\nname",
      "x".repeat(201),
      ...many,
    ]);
    const [e] = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "apply_submission.needs_human"));
    expect((e?.payload as { missingFields?: string[] } | undefined)?.missingFields).toEqual(
      many.slice(0, 20),
    );
  });

  it("stores no missing names for any other reason", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "captcha", APPLY_URL, ["question_1"]);
    const [e] = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "apply_submission.needs_human"));
    expect(e?.payload).not.toHaveProperty("missingFields");
  });

  it("names each missing field by its stored form's label and counts the rest", async () => {
    const { submissionId, jobId } = await inProgress();
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: [question("question_1", "Why Globex?"), question("question_2", "Start date")],
    });
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, [
      "question_2",
      "question_9",
    ]);
    const [h] = await listOpenHandoffs(db, candidateId);
    const missing = await readHandoffMissingFields(db, candidateId);
    expect(missing.get(h?.handoffId ?? "")).toEqual({ labels: ["Start date"], unnamed: 1 });
  });

  it("lists the labels in the order the form asks them", async () => {
    const { submissionId, jobId } = await inProgress();
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: [question("question_10", "First asked"), question("question_2", "Asked next")],
    });
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, [
      "question_10",
      "question_2",
    ]);
    const [h] = await listOpenHandoffs(db, candidateId);
    const missing = await readHandoffMissingFields(db, candidateId);
    expect(missing.get(h?.handoffId ?? "")?.labels).toEqual(["First asked", "Asked next"]);
  });

  it("counts every field as unnamed when the job has no stored form", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, [
      "a",
      "b",
    ]);
    const [h] = await listOpenHandoffs(db, candidateId);
    const missing = await readHandoffMissingFields(db, candidateId);
    expect(missing.get(h?.handoffId ?? "")).toEqual({ labels: [], unnamed: 2 });
  });

  it("gives nothing for a closed handoff or another candidate", async () => {
    const { submissionId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "unmapped_required", APPLY_URL, ["a"]);
    const other = await readHandoffMissingFields(db, CandidateId.parse(randomUUID()));
    const [h] = await listOpenHandoffs(db, candidateId);
    await resolveHandoff(db, { candidateId, handoffId: h?.handoffId ?? "", outcome: "gave_up" });
    const closed = await readHandoffMissingFields(db, candidateId);
    expect([other.size, closed.size]).toEqual([0, 0]);
  });

  it("returns diagnostic step codes and job details on listOpenHandoffs and readApplicationStops", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "driver_error", APPLY_URL);
    await recordDiagnostic(db, candidateId, submissionId, {
      trace: { reason: "driver_error", steps: [{ step: "open", outcome: "timed_out" }] },
      screenshotPng: null,
    });
    const [open] = await listOpenHandoffs(db, candidateId);
    const stops = await readApplicationStops(db, candidateId, [applicationId]);
    expect([open?.jobTitle, open?.diagnosticSteps, stops.get(applicationId)]).toEqual([
      "Engineer",
      [{ step: "open", outcome: "timed_out" }],
      {
        reason: "driver_error",
        pressed: false,
        steps: [{ step: "open", outcome: "timed_out" }],
      },
    ]);
  });
});

// NS-562 (ADR-0094): the job site's answer, one fixed code on the existing stop event.
describe("the site's answer on a stop", () => {
  const payloadOf = async (submissionId: string) => {
    const [row] = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, `apply_submission:${submissionId}:needs_human`));
    return row?.payload;
  };

  it("keeps a listed code on the stop event and reads it back for the application", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(
      db,
      candidateId,
      submissionId,
      "no_confirmation",
      APPLY_URL,
      undefined,
      "form",
      true,
      "lever_guard_refused",
    );
    const stops = await readApplicationStops(db, candidateId, [applicationId]);
    expect([
      (await payloadOf(submissionId))?.siteAnswer,
      stops.get(applicationId)?.siteAnswer,
    ]).toEqual(["lever_guard_refused", "lever_guard_refused"]);
  });

  it("writes and reads nothing new for a stop with no answer", async () => {
    const { submissionId, applicationId } = await inProgress();
    await recordNeedsHuman(db, candidateId, submissionId, "no_confirmation", APPLY_URL);
    const stops = await readApplicationStops(db, candidateId, [applicationId]);
    expect([
      "siteAnswer" in ((await payloadOf(submissionId)) ?? {}),
      "siteAnswer" in (stops.get(applicationId) ?? {}),
    ]).toEqual([false, false]);
  });

  // NS-602 slice 2: the open card carries the same answer, read the same way.
  it("gives an open handoff the stop's answer, and none for a stop without one", async () => {
    const answered = await inProgress();
    await recordNeedsHuman(
      db,
      candidateId,
      answered.submissionId,
      "no_confirmation",
      APPLY_URL,
      undefined,
      "form",
      true,
      "lever_guard_refused",
    );
    const plain = await inProgress();
    await recordNeedsHuman(db, candidateId, plain.submissionId, "no_confirmation", APPLY_URL);
    const open = await listOpenHandoffs(db, candidateId);
    const of = (submissionId: string) => open.find((h) => h.submissionId === submissionId);
    expect([
      of(answered.submissionId)?.siteAnswer,
      "siteAnswer" in (of(plain.submissionId) ?? {}),
    ]).toEqual(["lever_guard_refused", false]);
  });

  it("never writes a URL, status or page text a caller passes as the answer", async () => {
    const { submissionId } = await inProgress();
    const forged = "https://jobs.example.com/examplecorp/apply?status=200 Thank you" as never;
    await recordNeedsHuman(
      db,
      candidateId,
      submissionId,
      "no_confirmation",
      APPLY_URL,
      undefined,
      "form",
      true,
      forged,
    );
    expect(JSON.stringify(await payloadOf(submissionId))).not.toMatch(/https|status|Thank/);
  });
});

// NS-602 slice 2: the check stops' times for the metrics page, read-only, codes and times only.
describe("readCheckStopRows", () => {
  it("reads each check stop's opening and how it closed, and leaves out other stops", async () => {
    // From the beginning: this file pins the database's clock to a fixed day.
    const since = new Date(0);
    const check = await inProgress();
    await recordNeedsHuman(db, candidateId, check.submissionId, "captcha", APPLY_URL);
    const failed = await inProgress();
    await recordNeedsHuman(db, candidateId, failed.submissionId, "driver_error", APPLY_URL);
    const open = await listOpenHandoffs(db, candidateId);
    const captcha = open.find((h) => h.submissionId === check.submissionId);
    if (!captcha) throw new Error("no handoff");
    await resolveHandoff(db, { candidateId, handoffId: captcha.handoffId, outcome: "gave_up" });
    const rows = await readCheckStopRows(db, candidateId, since);
    expect(
      rows.map((r) => [r.reason, r.outcome, r.closedAt instanceof Date, Object.keys(r).sort()]),
    ).toEqual([["captcha", "gave_up", true, ["closedAt", "openedAt", "outcome", "reason"]]]);
  });

  it("still reads an open card opened before the window, so none waiting is missed", async () => {
    const check = await inProgress();
    await recordNeedsHuman(db, candidateId, check.submissionId, "mfa", APPLY_URL);
    const rows = await readCheckStopRows(db, candidateId, new Date("2100-01-01T00:00:00Z"));
    expect(rows.map((r) => [r.reason, r.closedAt])).toEqual([["mfa", null]]);
  });

  it("holds the measure's check reasons equal to the reasons a check opens a card for", () => {
    expect([...CHECK_REASONS].sort()).toEqual([...CHALLENGE_REASONS].sort());
  });

  it("reads nothing closed before the window, or another candidate's", async () => {
    const check = await inProgress();
    await recordNeedsHuman(db, candidateId, check.submissionId, "mfa", APPLY_URL);
    const [open] = await listOpenHandoffs(db, candidateId);
    if (!open) throw new Error("no handoff");
    await resolveHandoff(db, { candidateId, handoffId: open.handoffId, outcome: "gave_up" });
    const other = await seedApplication(db, "awaiting_approval");
    expect([
      await readCheckStopRows(db, candidateId, new Date("2100-01-01T00:00:00Z")),
      await readCheckStopRows(db, CandidateId.parse(other.candidateId), new Date(0)),
    ]).toEqual([[], []]);
  });
});
