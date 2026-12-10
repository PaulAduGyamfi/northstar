import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId, feedLine, UNDO_WINDOW_MS } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSubmission, recordNeedsHuman, recordSubmitPressed } from "./apply-write.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { clearHandoffByMail, mailClearKey } from "./handoff-mail-write.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { resolveHandoff } from "./handoff-write.js";
import { recordMailClassification } from "./mail-classification-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { mailStatusKeys } from "./mail-status-write.js";
import { application, domainEvent } from "./schema.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// A confirmation email clears a handoff (NS-427, the outcome's migration) on PGlite. Synthetic ids, invented
// Gmail ids and an example.com apply URL only.

const NOW = new Date("2026-12-10T12:00:00Z");
const LATER = new Date("2026-12-10T14:00:00Z");
const EARLIER = new Date("2026-12-10T09:00:00Z");
const APPLY_URL = "https://boards.example.com/acme/jobs/1";
const POSTING = "job-1:boards.example.com/acme/jobs/1";
const SHA = "e".repeat(64);
const MAIL = "18c3f0a2b4d6ec01";
const CHECK_VIOLATION = "23514";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(() => close());

// An approval past its undo window, decided by Paul.
async function approvedDecision(): Promise<string> {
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
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS));
  return outcome.value.decisionId;
}

// A run that stopped on the form, pressed or not, for `reason`. Returns the handoff's id.
async function stopped(
  opts: { pressed?: boolean; reason?: "no_confirmation" | "driver_error" | "form_changed" } = {},
): Promise<string> {
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId,
    decisionId: await approvedDecision(),
    ats: "greenhouse",
    postingId: POSTING,
  });
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  const claimId = claimed.value.submission.submissionId;
  if (opts.pressed ?? true) {
    const press = await recordSubmitPressed(db, candidateId, claimId);
    if (!press.ok) throw new Error(press.error.kind);
  }
  const ended = await recordNeedsHuman(
    db,
    candidateId,
    claimId,
    opts.reason ?? "no_confirmation",
    APPLY_URL,
  );
  if (!ended.ok) throw new Error(ended.error.kind);
  const [h] = await db
    .select({ id: applyHandoff.id })
    .from(applyHandoff)
    .where(eq(applyHandoff.submissionId, claimId));
  if (!h) throw new Error("no handoff");
  return h.id;
}

// A sorted email about the application: by default a rules-sorted confirmation that matchMail
// linked from the company's own domain, received after the stop.
async function email(
  over: {
    id?: string;
    kind?: string;
    by?: "company" | "ats";
    decidedBy?: "rules" | "model";
    receivedAt?: Date;
    step?: "tag" | "thread" | "sender";
  } = {},
) {
  const id = over.id ?? MAIL;
  await recordMailLink(db, {
    candidateId,
    message: { id, threadId: id, receivedAt: over.receivedAt ?? LATER },
    decision: {
      kind: "linked",
      applicationId,
      step: over.step ?? "tag",
      senderVerified: true,
      verifiedBy: over.by ?? "company",
    },
  });
  await recordMailClassification(db, {
    candidateId,
    gmailMessageId: id,
    result: {
      outcome: "classified",
      kind: over.kind ?? "confirmation",
      stageSignal: "none",
      decidedBy: over.decidedBy ?? "rules",
    },
  });
}

const clear = (gmailMessageId = MAIL) =>
  clearHandoffByMail(db, { candidateId, applicationId, gmailMessageId });
const statusNow = async () =>
  (
    await db
      .select({ s: application.status })
      .from(application)
      .where(eq(application.id, applicationId))
  )[0]?.s;
const outcomeOf = async (handoffId: string) =>
  (
    await db
      .select({ outcome: applyHandoffDone.outcome })
      .from(applyHandoffDone)
      .where(eq(applyHandoffDone.handoffId, handoffId))
  )[0]?.outcome;
const eventsNamed = async (key: string) =>
  db
    .select({ actor: domainEvent.actor, payload: domainEvent.payload, type: domainEvent.type })
    .from(domainEvent)
    .where(and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.idempotencyKey, key)));

describe("clearHandoffByMail", () => {
  it("closes a pressed no_confirmation stop and moves the application to submitted, then confirmed, by the system", async () => {
    const handoffId = await stopped();
    await email();
    const result = await clear();
    const [sent] = await eventsNamed(mailClearKey(MAIL));
    const [confirmed] = await eventsNamed(mailStatusKeys(MAIL).move);
    const [resolved] = await eventsNamed(`apply_handoff:${handoffId}:resolved`);
    expect([
      result,
      await outcomeOf(handoffId),
      await statusNow(),
      sent?.actor,
      sent?.payload,
      confirmed?.actor,
      confirmed?.payload,
      resolved?.actor,
      resolved?.payload,
    ]).toEqual([
      { ok: true, value: { replayed: false } },
      "mail_confirmed",
      "confirmed",
      "system",
      {
        from: "needs_human",
        to: "submitted",
        submittedVia: "approved",
        reasonCode: "mail_confirmed_handoff",
      },
      "system",
      { from: "submitted", to: "confirmed", reasonCode: "mail_verified", mailKind: "confirmation" },
      "system",
      { applicationId, outcome: "mail_confirmed" },
    ]);
  });

  it("clearing twice closes once and moves once", async () => {
    const handoffId = await stopped();
    await email();
    await clear();
    const again = await clear();
    const closes = await db
      .select({ id: applyHandoffDone.id })
      .from(applyHandoffDone)
      .where(eq(applyHandoffDone.handoffId, handoffId));
    const moves = await eventsNamed(mailClearKey(MAIL));
    expect([again, closes.length, moves.length, await statusNow()]).toEqual([
      { ok: true, value: { replayed: true } },
      1,
      1,
      "confirmed",
    ]);
  });

  it("finishes the moves when an earlier run stopped right after closing the handoff", async () => {
    const handoffId = await stopped();
    await email();
    // The close alone, as a run that crashed before its moves would leave it.
    await db
      .insert(applyHandoffDone)
      .values({ candidateId, handoffId, outcome: "mail_confirmed", doneAt: NOW });
    const result = await clear();
    expect([result.ok, await statusNow()]).toEqual([true, "confirmed"]);
  });

  it("clears a pressed driver_error stop too, where the form may also have gone out", async () => {
    const handoffId = await stopped({ reason: "driver_error" });
    await email();
    const result = await clear();
    expect([result.ok, await outcomeOf(handoffId), await statusNow()]).toEqual([
      true,
      "mail_confirmed",
      "confirmed",
    ]);
  });

  it("does nothing for a stop that was never pressed", async () => {
    const handoffId = await stopped({ pressed: false });
    await email();
    expect([await clear(), await outcomeOf(handoffId), await statusNow()]).toEqual([
      { ok: false, error: { kind: "NotEligible" } },
      undefined,
      "needs_human",
    ]);
  });

  it("does nothing for a stop where the form can't have gone out", async () => {
    const handoffId = await stopped({ reason: "form_changed" });
    await email();
    expect([(await clear()).ok, await outcomeOf(handoffId), await statusNow()]).toEqual([
      false,
      undefined,
      "needs_human",
    ]);
  });

  it("does nothing for an email the model sorted, one only the job site vouched for, or another kind", async () => {
    const handoffId = await stopped();
    await email({ id: "18c3f0a2b4d6ec02", decidedBy: "model" });
    await email({ id: "18c3f0a2b4d6ec03", by: "ats" });
    await email({ id: "18c3f0a2b4d6ec04", kind: "info_other" });
    const results = [
      await clear("18c3f0a2b4d6ec02"),
      await clear("18c3f0a2b4d6ec03"),
      await clear("18c3f0a2b4d6ec04"),
    ];
    expect([results.map((r) => r.ok), await outcomeOf(handoffId), await statusNow()]).toEqual([
      [false, false, false],
      undefined,
      "needs_human",
    ]);
  });

  it("does nothing for a confirmation linked only by its sender, which may be another job at the company", async () => {
    const handoffId = await stopped();
    await email({ step: "sender" });
    expect([await clear(), await outcomeOf(handoffId), await statusNow()]).toEqual([
      { ok: false, error: { kind: "NotEligible" } },
      undefined,
      "needs_human",
    ]);
  });

  it("clears on a confirmation in a thread already linked to the application", async () => {
    await stopped();
    await email({ step: "thread" });
    expect([(await clear()).ok, await statusNow()]).toEqual([true, "confirmed"]);
  });

  it("does nothing for an email received before the stop opened", async () => {
    await stopped();
    await email({ receivedAt: EARLIER });
    expect([(await clear()).ok, await statusNow()]).toEqual([false, "needs_human"]);
  });

  it("leaves a handoff Paul closed himself alone and says it changed", async () => {
    const handoffId = await stopped();
    await email();
    const resolved = await resolveHandoff(db, { candidateId, handoffId, outcome: "gave_up" });
    expect([resolved.ok, await clear(), await outcomeOf(handoffId)]).toEqual([
      true,
      { ok: false, error: { kind: "Changed" } },
      "gave_up",
    ]);
  });

  it("gives the feed a line for the cleared handoff", async () => {
    await stopped();
    await email();
    await clear();
    const [sent] = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, mailClearKey(MAIL)));
    expect(sent ? feedLine(sent) : null).toBe(
      "Application sent (the company's email confirmed it went through)",
    );
  });
});

describe("the move to submitted and the close's guard", () => {
  it("refuses needs_human → submitted by the system without a handoff the email cleared", async () => {
    await stopped();
    await email();
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "needs_human",
      to: "submitted",
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: mailClearKey(MAIL),
      reasonCode: "mail_confirmed_handoff",
      submittedVia: "approved",
    });
    expect([moved, await statusNow()]).toEqual([
      { ok: false, error: { kind: "NotMailConfirmed" } },
      "needs_human",
    ]);
  });

  it("refuses needs_human → submitted by the system with any other reason code", async () => {
    await stopped();
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "needs_human",
      to: "submitted",
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:sneaky`,
      reasonCode: "mail_verified",
      submittedVia: "approved",
    });
    expect(moved).toEqual({ ok: false, error: { kind: "NotMailConfirmed" } });
  });

  it("the database refuses mail_confirmed on a stop that was never pressed", async () => {
    const handoffId = await stopped({ pressed: false });
    const state = await sqlState(
      db
        .insert(applyHandoffDone)
        .values({ candidateId, handoffId, outcome: "mail_confirmed", doneAt: NOW }),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });

  it("the database refuses mail_confirmed on a stop where the form can't have gone out", async () => {
    const handoffId = await stopped({ reason: "form_changed" });
    const state = await sqlState(
      db
        .insert(applyHandoffDone)
        .values({ candidateId, handoffId, outcome: "mail_confirmed", doneAt: NOW }),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });
});
