import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerDraft } from "./answer-draft-schema.js";
import {
  type AnswerDraftInput,
  answerRequestIds,
  bankApprovedAnswer,
  editAnswerDraft,
  fileAnswerDraft,
  fileTypedAnswer,
  missingAnswerDrafts,
  readAnswerDraft,
  readAnswerDraftKeys,
  readApplicationAnswerDrafts,
  readApprovedAnswerDrafts,
  readFieldAnswers,
  reviewApplicationAnswer,
} from "./answer-draft-write.js";
import { bankAnswer } from "./answer-schema.js";
import { answerContentSha256, readBankAnswer, saveApprovedAnswer } from "./answer-write.js";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import {
  decideApprovals,
  listPendingApprovals,
  requestApproval,
  requestTypedAnswer,
  setApprovalPolicies,
  undoDecision,
  withdrawApproval,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readPipelineWork } from "./pipeline-state-read.js";
import { experienceAtom, profileSource } from "./profile-schema.js";
import { readApprovalsToNotify } from "./push-approval-write.js";
import * as schema from "./schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";

// Answer drafts filed with the Gate and banked once approved (NS-281 slice 3) on PGlite.
// Synthetic text and invented ids only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const T0 = new Date("2026-11-28T06:00:00.000Z");
const AFTER_UNDO = 3 * 60 * 1000;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let answers = 0;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, T0);
});
afterEach(() => close());

function draft(over: Partial<AnswerDraftInput> = {}): AnswerDraftInput {
  answers += 1;
  return {
    candidateId,
    answerId: `00000000-0000-4000-8000-${String(answers).padStart(12, "0")}`,
    applicationId,
    fieldName: "question_101",
    canonicalId: "why-this-company",
    kind: "company_specific",
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
    ...over,
  };
}

async function approve(requestId: string): Promise<string> {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  if (!decided.ok) throw new Error(decided.error.kind);
  const result = decided.value[0]?.result;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

const later = () => setGateClock(db, new Date(T0.getTime() + AFTER_UNDO));

async function groundedInput(
  text = "I built checkout retries in Go.",
  quote = "built checkout retries in Go",
  sentence = text,
  sourceQuote = text,
): Promise<AnswerDraftInput> {
  const [existing] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(eq(profileSource.candidateId, candidateId));
  const [source] = existing
    ? [existing]
    : await db
        .insert(profileSource)
        .values({ candidateId, kind: "resume", fileName: "resume.pdf", textSha256: "a".repeat(64) })
        .returning({ id: profileSource.id });
  if (!source) throw new Error("no source");
  const [atom] = await db
    .insert(experienceAtom)
    .values({
      candidateId,
      sourceId: source.id,
      what: "Built checkout retries",
      sourceQuote,
      position: 0,
    })
    .returning({ id: experienceAtom.id });
  if (!atom) throw new Error("no atom");
  return draft({
    shortText: text,
    atomIds: [atom.id],
    grounding: {
      sentences: [{ text: sentence, cites: [{ id: atom.id, quote }] }],
      followUps: [],
    },
  });
}

async function answerRule(maxPerDay?: number): Promise<void> {
  const saved = await setApprovalPolicies(db, {
    candidateId,
    rules: [{ name: "Grounded answers", kind: "answer", ...(maxPerDay ? { maxPerDay } : {}) }],
  });
  if (!saved.ok) throw new Error("rule refused");
}

async function policyApproved(requestId: string): Promise<boolean> {
  const decisions = await db
    .select({ by: approvalDecision.decidedBy })
    .from(approvalDecision)
    .where(eq(approvalDecision.requestId, requestId));
  return decisions.some((d) => d.by === "policy");
}

// A policy decision inserted straight into the table, as no Gate path would: the commit-time
// trigger must hold it to the stored draft's grounding by itself.
async function directPolicyDecision(requestId: string): Promise<string | null> {
  const saved = await setApprovalPolicies(db, {
    candidateId,
    rules: [{ name: "Grounded answers", kind: "answer" }],
  });
  if (!saved.ok) throw new Error("rule refused");
  return sqlState(
    db.insert(approvalDecision).values({
      candidateId,
      requestId,
      decision: "approved",
      decidedBy: "policy",
      policySetId: saved.value.policySetId,
      ruleName: "Grounded answers",
      decidedAt: T0,
      effectiveAt: T0,
    }),
  );
}

async function decisionCount(requestId: string): Promise<number> {
  return (
    await db
      .select({ id: approvalDecision.id })
      .from(approvalDecision)
      .where(eq(approvalDecision.requestId, requestId))
  ).length;
}

describe("the code's check and the database's agree (NS-365 review)", () => {
  it("keeps a draft whose sentence ends in a line break for Paul, stored, instead of losing it", async () => {
    await answerRule();
    const input = await groundedInput(
      "I built checkout retries in Go.",
      "built checkout retries in Go",
      "I built checkout retries in Go.\n",
    );
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error("filing refused");
    expect([
      filed.value.stored,
      await policyApproved(filed.value.requestId),
      (await readAnswerDraft(db, candidateId, filed.value.requestId))?.shortText,
    ]).toEqual([true, false, "I built checkout retries in Go."]);
  });

  it("keeps a draft quoting a resume line with a ligature for Paul, stored, instead of losing it", async () => {
    await answerRule();
    const input = await groundedInput(
      "I built efficient checkout retries.",
      "built efficient checkout retries",
      "I built efficient checkout retries.",
      "I built e\ufb03cient checkout retries.",
    );
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error("filing refused");
    expect([filed.value.stored, await policyApproved(filed.value.requestId)]).toEqual([
      true,
      false,
    ]);
  });
});

describe("the commit-time trigger on its own (NS-365 review)", () => {
  it("accepts a policy decision over a stored draft the rule would pass", async () => {
    const filed = await fileAnswerDraft(db, await groundedInput());
    if (!filed.ok) throw new Error("filing refused");
    expect(await directPolicyDecision(filed.value.requestId)).toBe(null);
  });

  it("refuses one whose cited resume line was superseded since filing, storing nothing", async () => {
    const filed = await fileAnswerDraft(db, await groundedInput());
    if (!filed.ok) throw new Error("filing refused");
    await db
      .update(profileSource)
      .set({ supersededAt: T0 })
      .where(eq(profileSource.candidateId, candidateId));
    expect([
      await directPolicyDecision(filed.value.requestId),
      await decisionCount(filed.value.requestId),
    ]).toEqual([CHECK_VIOLATION, 0]);
  });

  it("refuses one whose quote isn't in its cited line, storing nothing", async () => {
    const filed = await fileAnswerDraft(
      db,
      await groundedInput("I built checkout retries in Go.", "built billing retries in Go"),
    );
    if (!filed.ok) throw new Error("filing refused");
    expect([
      await directPolicyDecision(filed.value.requestId),
      await decisionCount(filed.value.requestId),
    ]).toEqual([CHECK_VIOLATION, 0]);
  });

  it("refuses one over a grounded draft that also has a long text, storing nothing", async () => {
    const filed = await fileAnswerDraft(db, {
      ...(await groundedInput()),
      longText: "Anything at all, checked by nobody.",
    });
    if (!filed.ok) throw new Error("filing refused");
    expect([
      await directPolicyDecision(filed.value.requestId),
      await decisionCount(filed.value.requestId),
    ]).toEqual([CHECK_VIOLATION, 0]);
  });

  it("refuses one over a draft with no grounding, storing nothing", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error("filing refused");
    expect([
      await directPolicyDecision(filed.value.requestId),
      await decisionCount(filed.value.requestId),
    ]).toEqual([CHECK_VIOLATION, 0]);
  });
});

describe("banking a rule's approval (NS-365 review)", () => {
  async function policyBankable() {
    await answerRule();
    const input = await groundedInput();
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error("filing refused");
    await later();
    const [approved] = await readApprovedAnswerDrafts(db, candidateId);
    if (!approved) throw new Error("policy approval not effective");
    if (input.kind === "this_application") throw new Error("a bank kind is needed here");
    const base = {
      candidateId,
      answerId: input.answerId,
      kind: input.kind,
      canonicalId: input.canonicalId,
      shortText: input.shortText,
      longText: input.longText,
      decisionId: approved.decisionId,
      applicationId: input.applicationId,
      edited: false,
      confidence: input.confidence,
      storyIds: [...input.storyIds],
      atomIds: [...input.atomIds],
      traceId: null,
    };
    return { base, requestId: filed.value.requestId, decisionId: approved.decisionId };
  }

  it("refuses an edited answer under a rule's approval", async () => {
    const { base } = await policyBankable();
    const saved = await saveApprovedAnswer(db, { ...base, edited: true });
    expect(saved.ok ? "saved" : saved.error.kind).toBe("DecidedByPolicy");
  });

  it("refuses citations other than the stored draft's under a rule's approval", async () => {
    const { base } = await policyBankable();
    const saved = await saveApprovedAnswer(db, { ...base, atomIds: [] });
    expect(saved.ok ? "saved" : saved.error.kind).toBe("DecidedByPolicy");
  });

  it("banks the stored draft as the system, saying a rule banked it", async () => {
    const { requestId, decisionId } = await policyBankable();
    const banked = await bankApprovedAnswer(db, { candidateId, requestId, decisionId });
    if (!banked.ok) throw new Error(banked.error.kind);
    const [event] = await db
      .select({ actor: domainEvent.actor, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "answer.approved"));
    expect(event).toEqual({ actor: "system", reason: "A grounded answer was banked by rule" });
  });
});

describe("optional grounded answer rule", () => {
  it("approves a fresh, cited draft from the current resume and replays one decision", async () => {
    await answerRule();
    const input = await groundedInput();
    const first = await fileAnswerDraft(db, input);
    const replay = await fileAnswerDraft(db, input);
    if (!first.ok || !replay.ok) throw new Error("filing refused");
    expect([
      await policyApproved(first.value.requestId),
      replay.value.requestId,
      replay.value.replayed,
    ]).toEqual([true, first.value.requestId, true]);
    await later();
    const [approved] = await readApprovedAnswerDrafts(db, candidateId);
    if (!approved) throw new Error("policy approval not effective");
    const banked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: first.value.requestId,
      decisionId: approved.decisionId,
    });
    expect([banked.ok, banked.ok && banked.value.saved]).toEqual([true, true]);
    const [saved] = await db.select().from(bankAnswer).where(eq(bankAnswer.id, input.answerId));
    expect(saved?.approvalDecisionId).toBe(approved.decisionId);
  });

  it("keeps an unsupported quote or missing citation for Paul", async () => {
    await answerRule();
    const unsupported = await groundedInput();
    const wrongQuote = unsupported.grounding?.sentences[0]?.cites[0];
    if (!wrongQuote) throw new Error("missing test citation");
    wrongQuote.quote = "built billing retries in Go";
    const first = await fileAnswerDraft(db, unsupported);
    if (!first.ok) throw new Error("filing refused");
    expect(await policyApproved(first.value.requestId)).toBe(false);
    const missing = await groundedInput();
    const missingCite = missing.grounding?.sentences[0]?.cites[0];
    if (!missingCite) throw new Error("missing test citation");
    missingCite.id = "00000000-0000-4000-8000-000000000999";
    const second = await fileAnswerDraft(db, missing);
    if (!second.ok) throw new Error("filing refused");
    expect(await policyApproved(second.value.requestId)).toBe(false);
  });

  it("keeps a draft on a superseded resume for Paul", async () => {
    await answerRule();
    const input = await groundedInput();
    await db
      .update(profileSource)
      .set({ supersededAt: T0 })
      .where(eq(profileSource.candidateId, candidateId));
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error("filing refused");
    expect(await policyApproved(filed.value.requestId)).toBe(false);
  });

  it("caps policy approvals and leaves Paul-typed answers manual", async () => {
    await answerRule(1);
    const first = await fileAnswerDraft(db, await groundedInput());
    const second = await fileAnswerDraft(db, await groundedInput());
    if (!first.ok || !second.ok) throw new Error("filing refused");
    expect([
      await policyApproved(first.value.requestId),
      await policyApproved(second.value.requestId),
    ]).toEqual([true, false]);
    const typed = await fileTypedAnswer(db, {
      candidateId,
      applicationId,
      fieldName: "question_102",
      canonicalId: "strengths",
      kind: "reusable_narrative",
      confidence: 1,
      text: "I built checkout retries in Go.",
    });
    if (!typed.ok) throw new Error("typed answer refused");
    expect(await policyApproved(typed.value.requestId)).toBe(false);
  });
});

it("uses an edited approval to resume the same application after the undo window", async () => {
  const input = draft();
  const filed = await fileAnswerDraft(db, input);
  if (!filed.ok) throw new Error(filed.error.kind);
  const text = "I helped a team move its billing tools.";
  expect(
    await reviewApplicationAnswer(db, {
      ...input,
      requestId: filed.value.requestId,
      text,
    }),
  ).toBe(true);
  expect((await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey).toBeUndefined();
  await later();
  const [approved] = await readApprovedAnswerDrafts(db, candidateId);
  if (!approved) throw new Error("Missing edited approval");
  expect(approved.requestId).not.toBe(filed.value.requestId);
  expect((await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey).toBe(
    approved.decisionId,
  );
  expect((await bankApprovedAnswer(db, { candidateId, ...approved })).ok).toBe(true);
  expect((await readBankAnswer(db, candidateId, input.canonicalId))?.shortText).toBe(text);
});

describe("fileAnswerDraft", () => {
  it("files the draft as a pending answer request and stores what Paul approves", async () => {
    const input = draft();
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error(filed.error.kind);
    const stored = await readAnswerDraft(db, candidateId, filed.value.requestId);
    expect([
      filed.value.stored,
      (await listPendingApprovals(db, candidateId)).map((p) => [p.kind, p.subject]),
      stored?.shortText,
      stored?.answerId,
      stored?.applicationId,
    ]).toEqual([
      true,
      [["answer", `answer:${input.answerId}`]],
      input.shortText,
      input.answerId,
      applicationId,
    ]);
  });

  it("stores nothing new when the same draft is filed twice", async () => {
    const input = draft();
    const first = await fileAnswerDraft(db, input);
    const second = await fileAnswerDraft(db, input);
    if (!first.ok || !second.ok) throw new Error("not filed");
    const rows = await db.select({ id: answerDraft.id }).from(answerDraft);
    expect([second.value.stored, second.value.requestId, rows.length]).toEqual([
      false,
      first.value.requestId,
      1,
    ]);
  });

  it("refuses a draft of the wrong shape by field, storing nothing", async () => {
    const filed = await fileAnswerDraft(db, draft({ shortText: " ", canonicalId: "Bad Id" }));
    const rows = await db.select({ id: answerDraft.id }).from(answerDraft);
    expect([filed.ok ? null : filed.error, rows.length]).toEqual([
      { kind: "InvalidRequest", fields: ["canonicalId", "shortText"] },
      0,
    ]);
  });

  it("never auto-approves: the request carries no policy facts", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    const [request] = await db
      .select({ facts: approvalRequest.facts })
      .from(approvalRequest)
      .where(eq(approvalRequest.id, filed.value.requestId));
    expect([filed.value.decision, request?.facts]).toEqual([null, null]);
  });

  it("refuses an application that isn't the candidate's, storing nothing", async () => {
    const other = await seedApplication(db, "queued");
    let state: string | undefined;
    try {
      await fileAnswerDraft(db, draft({ applicationId: other.applicationId }));
    } catch (e) {
      state = (e as Error).message;
    }
    const rows = await db.select({ id: answerDraft.id }).from(answerDraft);
    expect([state, rows.length]).toEqual(["answer_draft insert failed", 0]);
  });
});

describe("fileTypedAnswer (NS-341)", () => {
  const typed = () => ({
    candidateId,
    applicationId,
    fieldName: "question_102",
    canonicalId: "why-this-company",
    kind: "company_specific" as const,
    confidence: 0.9,
    text: "I want to build payments tools here.",
  });

  it("files Paul's own answer as a waiting answer request by him, citing nothing", async () => {
    const filed = await fileTypedAnswer(db, typed());
    if (!filed.ok) throw new Error(filed.error.kind);
    const stored = await readAnswerDraft(db, candidateId, filed.value.requestId);
    const [request] = await db
      .select({ actor: approvalRequest.actor, kind: approvalRequest.kind })
      .from(approvalRequest)
      .where(eq(approvalRequest.id, filed.value.requestId));
    expect([
      filed.value.decision,
      request,
      stored?.writtenByPaul,
      stored?.shortText,
      stored?.storyIds,
      stored?.atomIds,
      stored?.longText,
    ]).toEqual([
      null,
      { actor: "user", kind: "answer" },
      true,
      "I want to build payments tools here.",
      [],
      [],
      null,
    ]);
  });

  it("marks a drafted answer as not written by Paul", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    expect((await readAnswerDraft(db, candidateId, filed.value.requestId))?.writtenByPaul).toBe(
      false,
    );
  });

  it("banks Paul's answer under its question only once he approves it", async () => {
    const filed = await fileTypedAnswer(db, typed());
    if (!filed.ok) throw new Error(filed.error.kind);
    const before = await readBankAnswer(db, candidateId, "why-this-company");
    const decisionId = await approve(filed.value.requestId);
    await later();
    const banked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: filed.value.requestId,
      decisionId,
    });
    expect([
      before,
      banked.ok && banked.value.saved,
      (await readBankAnswer(db, candidateId, "why-this-company"))?.shortText,
    ]).toEqual([null, true, "I want to build payments tools here."]);
  });

  it("refuses a second answer while one for the question is still open, and allows one after a rejection", async () => {
    const first = await fileTypedAnswer(db, typed());
    if (!first.ok) throw new Error(first.error.kind);
    const second = await fileTypedAnswer(db, typed());
    await decideApprovals(db, {
      candidateId,
      requestIds: [first.value.requestId],
      decision: "reject",
      reason: "not quite",
    });
    const third = await fileTypedAnswer(db, typed());
    expect([second.ok ? null : second.error, third.ok]).toEqual([{ kind: "AlreadyWaiting" }, true]);
  });

  it("banks nothing when Paul rejects his own answer", async () => {
    const filed = await fileTypedAnswer(db, typed());
    if (!filed.ok) throw new Error(filed.error.kind);
    await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "reject",
      reason: "not quite",
    });
    await later();
    expect([
      await readApprovedAnswerDrafts(db, candidateId),
      await readBankAnswer(db, candidateId, "why-this-company"),
    ]).toEqual([[], null]);
  });

  it("refuses an empty answer by field, storing nothing", async () => {
    const filed = await fileTypedAnswer(db, { ...typed(), text: "   " });
    expect([filed.ok ? null : filed.error, (await db.select().from(answerDraft)).length]).toEqual([
      { kind: "InvalidRequest", fields: ["shortText"] },
      0,
    ]);
  });
});

describe("requestTypedAnswer (NS-341)", () => {
  it("files an answer as Paul's even when a caller passes another kind", async () => {
    const filed = await requestTypedAnswer(db, {
      candidateId,
      subject: "answer:00000000-0000-4000-8000-00000000abce",
      contentSha256: "a".repeat(64),
      idempotencyKey: "typed:test",
      kind: "application_package",
    } as Parameters<typeof requestTypedAnswer>[1]);
    if (!filed.ok) throw new Error(filed.error.kind);
    const [request] = await db
      .select({ actor: approvalRequest.actor, kind: approvalRequest.kind })
      .from(approvalRequest)
      .where(eq(approvalRequest.id, filed.value.requestId));
    expect(request).toEqual({ actor: "user", kind: "answer" });
  });

  it("is still refused to every other caller of requestApproval", async () => {
    const asUser = await requestApproval(db, {
      candidateId,
      kind: "answer",
      subject: "answer:00000000-0000-4000-8000-00000000abcd",
      contentSha256: "a".repeat(64),
      facts: null,
      actor: "user",
      idempotencyKey: "user:test",
    });
    expect(asUser.ok ? null : asUser.error).toEqual({ kind: "InvalidRequest", fields: ["actor"] });
  });
});

describe("answer_draft is append-only", () => {
  it("refuses an update, a delete and a truncate", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    const states = [
      await sqlState(db.execute(sql`update answer_draft set short_text = 'changed'`)),
      await sqlState(db.execute(sql`delete from answer_draft`)),
      await sqlState(db.execute(sql`truncate answer_draft`)),
    ];
    expect(states).toEqual([RESTRICT_VIOLATION, RESTRICT_VIOLATION, RESTRICT_VIOLATION]);
  });

  it("refuses a row with no Gate request pinning its content", async () => {
    const state = await sqlState(
      db.insert(answerDraft).values({
        candidateId,
        requestId: "00000000-0000-4000-8000-00000000abcd",
        answerId: "00000000-0000-4000-8000-00000000abce",
        applicationId,
        fieldName: "question_1",
        canonicalId: "why-this-company",
        kind: "company_specific",
        shortText: "Text",
        longText: null,
        confidence: 0.5,
        storyIds: [],
        atomIds: [],
        contentSha256: "a".repeat(64),
      }),
    );
    expect(state).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe("readApprovedAnswerDrafts and bankApprovedAnswer", () => {
  it("lists an approved draft past its undo window, banks it once, then lists it no more", async () => {
    const input = draft();
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    const inWindow = await readApprovedAnswerDrafts(db, candidateId);
    await later();
    const listed = await readApprovedAnswerDrafts(db, candidateId);
    const first = await bankApprovedAnswer(db, {
      candidateId,
      requestId: filed.value.requestId,
      decisionId,
    });
    const second = await bankApprovedAnswer(db, {
      candidateId,
      requestId: filed.value.requestId,
      decisionId,
    });
    const banked = await readBankAnswer(db, candidateId, input.canonicalId);
    expect([
      inWindow,
      listed,
      first.ok ? first.value.saved : first.error,
      second.ok ? second.value.saved : second.error,
      banked?.shortText,
      await readApprovedAnswerDrafts(db, candidateId),
    ]).toEqual([
      [],
      [{ requestId: filed.value.requestId, decisionId }],
      true,
      false,
      input.shortText,
      [],
    ]);
  });

  it("leaves out a withdrawn request and refuses to bank a pending one", async () => {
    const withdrawn = await fileAnswerDraft(db, draft());
    const pending = await fileAnswerDraft(db, draft());
    if (!withdrawn.ok || !pending.ok) throw new Error("not filed");
    const decisionId = await approve(withdrawn.value.requestId);
    await later();
    const closed = await withdrawApproval(db, {
      candidateId,
      requestId: withdrawn.value.requestId,
      by: "user",
    });
    if (!closed.ok) throw new Error(closed.error.kind);
    // The pending draft has no decision of its own: banking it under another request's decision
    // is refused by the Gate, and so is banking the withdrawn draft under its own.
    const pendingBanked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: pending.value.requestId,
      decisionId,
    });
    const withdrawnBanked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: withdrawn.value.requestId,
      decisionId,
    });
    expect([
      await readApprovedAnswerDrafts(db, candidateId),
      pendingBanked.ok ? "banked" : pendingBanked.error.kind,
      withdrawnBanked.ok ? "banked" : withdrawnBanked.error.kind,
    ]).toEqual([[], "SubjectMismatch", "Withdrawn"]);
  });

  it("keeps the answer's text out of the error when the bank's insert fails", async () => {
    // Another candidate already banked an answer under the same id: the bank's primary key refuses
    // this one inside saveApprovedAnswer.
    const shared = draft();
    const otherSeed = await seedApplication(db, "queued");
    const otherId = CandidateId.parse(otherSeed.candidateId);
    const theirs = await fileAnswerDraft(db, {
      ...shared,
      candidateId: otherId,
      applicationId: otherSeed.applicationId,
    });
    const mine = await fileAnswerDraft(db, shared);
    if (!theirs.ok || !mine.ok) throw new Error("not filed");
    const theirDecision = await decideApprovals(db, {
      candidateId: otherId,
      requestIds: [theirs.value.requestId],
      decision: "approve",
    });
    if (!theirDecision.ok) throw new Error(theirDecision.error.kind);
    const theirDecisionId = theirDecision.value[0]?.result.ok
      ? theirDecision.value[0].result.value.decisionId
      : "";
    const myDecisionId = await approve(mine.value.requestId);
    await later();
    const banked = await bankApprovedAnswer(db, {
      candidateId: otherId,
      requestId: theirs.value.requestId,
      decisionId: theirDecisionId,
    });
    let message = "";
    try {
      await bankApprovedAnswer(db, {
        candidateId,
        requestId: mine.value.requestId,
        decisionId: myDecisionId,
      });
    } catch (e) {
      message = (e as Error).message;
    }
    expect([banked.ok, message, message.includes(shared.shortText)]).toEqual([
      true,
      "bank_answer save failed",
      false,
    ]);
  });

  it("answers NotFound for a request with no stored draft", async () => {
    const banked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: "00000000-0000-4000-8000-00000000dead",
      decisionId: "00000000-0000-4000-8000-00000000beef",
    });
    expect(banked).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("missingAnswerDrafts", () => {
  it("names only the candidate's answer requests with no stored draft", async () => {
    const filed = await fileAnswerDraft(db, draft());
    const bare = await requestApproval(db, {
      candidateId,
      kind: "answer",
      subject: "answer:00000000-0000-4000-8000-00000000f00d",
      contentSha256: "b".repeat(64),
      facts: null,
      actor: "system",
      idempotencyKey: "answer:bare",
    });
    const reply = await requestApproval(db, {
      candidateId,
      kind: "email_reply",
      subject: "email_reply:00000000-0000-4000-8000-00000000f00e",
      contentSha256: "c".repeat(64),
      facts: null,
      actor: "system",
      idempotencyKey: "reply:bare",
    });
    if (!filed.ok || !bare.ok || !reply.ok) throw new Error("not filed");
    const ids = [filed.value.requestId, bare.value.requestId, reply.value.requestId];
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      await missingAnswerDrafts(db, candidateId, ids),
      await missingAnswerDrafts(db, other, ids),
      await missingAnswerDrafts(db, candidateId, []),
    ]).toEqual([[bare.value.requestId], [], []]);
  });
});

describe("answerRequestIds (#794 audit M1)", () => {
  it("names only the candidate's answer requests, with or without a stored draft", async () => {
    const filed = await fileAnswerDraft(db, draft());
    const bare = await requestApproval(db, {
      candidateId,
      kind: "answer",
      subject: "answer:00000000-0000-4000-8000-00000000f00d",
      contentSha256: "b".repeat(64),
      facts: null,
      actor: "system",
      idempotencyKey: "answer:bare",
    });
    const reply = await requestApproval(db, {
      candidateId,
      kind: "email_reply",
      subject: "email_reply:00000000-0000-4000-8000-00000000f00e",
      contentSha256: "c".repeat(64),
      facts: null,
      actor: "system",
      idempotencyKey: "reply:bare",
    });
    if (!filed.ok || !bare.ok || !reply.ok) throw new Error("not filed");
    const ids = [filed.value.requestId, bare.value.requestId, reply.value.requestId];
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      [...(await answerRequestIds(db, candidateId, ids))].sort(),
      await answerRequestIds(db, other, ids),
      await answerRequestIds(db, candidateId, []),
    ]).toEqual([[filed.value.requestId, bare.value.requestId].sort(), [], []]);
  });
});

describe("readAnswerDraftKeys", () => {
  it("lists each draft's application and question, open until rejected or withdrawn", async () => {
    const pending = await fileAnswerDraft(db, draft({ canonicalId: "why-this-company" }));
    const rejected = await fileAnswerDraft(db, draft({ canonicalId: "strengths" }));
    const withdrawn = await fileAnswerDraft(db, draft({ canonicalId: "why-this-role" }));
    if (!pending.ok || !rejected.ok || !withdrawn.ok) throw new Error("not filed");
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [rejected.value.requestId],
      decision: "reject",
      reason: "Not how I'd say it",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    const closed = await withdrawApproval(db, {
      candidateId,
      requestId: withdrawn.value.requestId,
      by: "user",
    });
    if (!closed.ok) throw new Error(closed.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      (await readAnswerDraftKeys(db, candidateId))
        .map((k) => [k.canonicalId, k.applicationId === applicationId, k.open])
        .sort(),
      await readAnswerDraftKeys(db, other),
    ]).toEqual([
      [
        ["strengths", true, false],
        ["why-this-company", true, true],
        ["why-this-role", true, false],
      ],
      [],
    ]);
  });
});

describe("editAnswerDraft (NS-203 slice 6)", () => {
  const EDITED = "I led a billing migration and want to keep doing that work.";

  it("withdraws the waiting answer and files Paul's wording as his own, still waiting", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: filed.value.requestId,
      text: EDITED,
    });
    if (!edited.ok) throw new Error(edited.error.kind);
    const stored = await readAnswerDraft(db, candidateId, edited.value.requestId);
    expect([
      (await listPendingApprovals(db, candidateId)).map((p) => p.requestId),
      stored?.shortText,
      stored?.writtenByPaul,
      stored?.storyIds,
      stored?.contentSha256,
    ]).toEqual([
      [edited.value.requestId],
      EDITED,
      true,
      [],
      answerContentSha256({
        canonicalId: "why-this-company",
        kind: "company_specific",
        shortText: EDITED,
        longText: null,
        applicationId,
      }),
    ]);
  });

  it("refuses to approve the old request after the edit", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await editAnswerDraft(db, { candidateId, requestId: filed.value.requestId, text: EDITED });
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : null;
    expect(result?.ok).toBe(false);
  });

  it("puts the withdrawal and the new request in the feed", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await editAnswerDraft(db, { candidateId, requestId: filed.value.requestId, text: EDITED });
    const types = (await db.select({ type: domainEvent.type }).from(domainEvent)).map(
      (e) => e.type,
    );
    expect([
      types.filter((t) => t === "approval.withdrawn").length,
      types.filter((t) => t === "approval.requested").length,
    ]).toEqual([1, 2]);
  });

  it("stores nothing for unchanged text", async () => {
    const input = draft();
    const filed = await fileAnswerDraft(db, input);
    if (!filed.ok) throw new Error(filed.error.kind);
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: filed.value.requestId,
      text: ` ${input.shortText} `,
    });
    const rows = await db.select({ id: answerDraft.id }).from(answerDraft);
    expect([edited.ok ? null : edited.error, rows.length]).toEqual([{ kind: "Unchanged" }, 1]);
  });

  it("refuses an answer Paul already decided, keeping it as it was", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: filed.value.requestId,
      text: EDITED,
    });
    const rows = await db.select({ id: answerDraft.id }).from(answerDraft);
    expect([edited.ok ? null : edited.error, rows.length]).toEqual([{ kind: "NotPending" }, 1]);
  });

  it("keeps the answer waiting when the new one can't be filed: nothing of the edit stays", async () => {
    // A second open draft for the same question makes fileTypedAnswer refuse (AlreadyWaiting)
    // after the withdrawal, so the whole edit must roll back.
    const first = await fileAnswerDraft(db, draft());
    const second = await fileAnswerDraft(db, draft());
    if (!first.ok || !second.ok) throw new Error("not filed");
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: first.value.requestId,
      text: EDITED,
    });
    const pending = (await listPendingApprovals(db, candidateId)).map((p) => p.requestId);
    expect([edited.ok ? null : edited.error, pending.includes(first.value.requestId)]).toEqual([
      { kind: "NotPending" },
      true,
    ]);
  });

  it("never pushes Paul his own edited answer as waiting (his words, not news)", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await editAnswerDraft(db, { candidateId, requestId: filed.value.requestId, text: EDITED });
    expect(await readApprovalsToNotify(db, candidateId)).toEqual([]);
  });

  it("refuses another candidate's answer as not found", async () => {
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const edited = await editAnswerDraft(db, {
      candidateId: other,
      requestId: filed.value.requestId,
      text: EDITED,
    });
    expect(edited.ok ? null : edited.error).toEqual({ kind: "NotFound" });
  });
});

describe("answers for this application only (NS-374 item 10)", () => {
  const QUESTION = "What would you change about our onboarding flow?";
  const FIELD_ID = "field-0123456789abcdef";
  const forThisApplication = (over: Partial<AnswerDraftInput> = {}) =>
    draft({ kind: "this_application", canonicalId: FIELD_ID, question: QUESTION, ...over });

  it("stores the employer's question with the draft", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const stored = await readAnswerDraft(db, candidateId, filed.value.requestId);
    expect([stored?.kind, stored?.question, stored?.canonicalId]).toEqual([
      "this_application",
      QUESTION,
      FIELD_ID,
    ]);
  });

  it("refuses a this-application draft without its question", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication({ question: null }));
    expect(filed.ok ? "filed" : filed.error).toEqual({
      kind: "InvalidRequest",
      fields: ["question"],
    });
  });

  it("refuses a this-application draft under a catalog question's id", async () => {
    const filed = await fileAnswerDraft(
      db,
      forThisApplication({ canonicalId: "why-this-company" }),
    );
    expect(filed.ok ? "filed" : filed.error).toEqual({
      kind: "InvalidRequest",
      fields: ["canonicalId"],
    });
  });

  it("refuses a question on a bankable draft", async () => {
    const filed = await fileAnswerDraft(db, draft({ question: QUESTION }));
    expect(filed.ok ? "filed" : filed.error).toEqual({
      kind: "InvalidRequest",
      fields: ["question"],
    });
  });

  it("refuses the shape in the database too, whatever the code says", async () => {
    const refused = await sqlState(
      db.insert(answerDraft).values({
        candidateId,
        requestId: "00000000-0000-4000-8000-00000000f001",
        answerId: "00000000-0000-4000-8000-00000000f002",
        applicationId,
        fieldName: "question_101",
        canonicalId: "why-this-company",
        kind: "this_application",
        question: QUESTION,
        shortText: "x",
        longText: null,
        confidence: 0.5,
        storyIds: [],
        atomIds: [],
        contentSha256: "a".repeat(64),
      }),
    );
    expect(refused).toBe(CHECK_VIOLATION);
  });

  it("covers the question in the Gate's hash, and leaves other kinds' hashes as they were", () => {
    const base = {
      canonicalId: FIELD_ID,
      kind: "this_application" as const,
      shortText: "x",
      longText: null,
      applicationId,
    };
    const bank = { ...base, canonicalId: "why-this-company", kind: "company_specific" as const };
    expect([
      answerContentSha256({ ...base, question: "A?" }) ===
        answerContentSha256({ ...base, question: "B?" }),
      answerContentSha256({ ...bank, question: "ignored" }) === answerContentSha256(bank),
    ]).toEqual([false, true]);
  });

  it("is never approved by a rule, even a grounded one", async () => {
    await answerRule();
    const input = await groundedInput();
    const filed = await fileAnswerDraft(db, {
      ...input,
      kind: "this_application",
      canonicalId: FIELD_ID,
      question: QUESTION,
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await policyApproved(filed.value.requestId)).toBe(false);
  });

  it("is never banked once approved", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    await later();
    const banked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: filed.value.requestId,
      decisionId,
    });
    expect([
      await readApprovedAnswerDrafts(db, candidateId),
      banked.ok ? "banked" : banked.error,
    ]).toEqual([[], { kind: "NotBankable" }]);
  });

  it("is given to its own application's package once approved past the undo window", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    const during = await readFieldAnswers(db, candidateId, applicationId);
    await later();
    const after = await readFieldAnswers(db, candidateId, applicationId);
    expect([during, after.map((a) => [a.fieldName, a.question])]).toEqual([
      [],
      [["question_101", QUESTION]],
    ]);
  });

  it("is never given to another application", async () => {
    // A second application of the same candidate, on another job.
    const [j] = await db
      .insert(schema.job)
      .values({ candidateId, title: null, url: "https://jobs.example.com/second", status: "draft" })
      .returning({ id: schema.job.id });
    const [other] = await db
      .insert(schema.application)
      .values({ candidateId, jobId: j?.id ?? "", status: "queued" })
      .returning({ id: schema.application.id });
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    await later();
    expect(await readFieldAnswers(db, candidateId, other?.id ?? "")).toEqual([]);
  });

  it("refuses a rule's approval of one in the database too, even a grounded one", async () => {
    const input = await groundedInput();
    const filed = await fileAnswerDraft(db, {
      ...input,
      kind: "this_application",
      canonicalId: FIELD_ID,
      question: QUESTION,
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await directPolicyDecision(filed.value.requestId)).toBe(CHECK_VIOLATION);
  });

  it("gives nothing for an approval Paul undid", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    const undone = await undoDecision(db, { candidateId, decisionId });
    if (!undone.ok) throw new Error(undone.error.kind);
    await later();
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([]);
  });

  it("gives nothing for one Paul withdrew", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const withdrawn = await withdrawApproval(db, {
      candidateId,
      requestId: filed.value.requestId,
      by: "user",
    });
    if (!withdrawn.ok) throw new Error(withdrawn.error.kind);
    await later();
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([]);
  });

  it("keeps the job's question when Paul edits the answer, and gives his words once approved", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: filed.value.requestId,
      text: "I would add a short first-week checklist.",
    });
    if (!edited.ok) throw new Error(edited.error.kind);
    await approve(edited.value.requestId);
    await later();
    expect(
      (await readFieldAnswers(db, candidateId, applicationId)).map((a) => [a.question, a.text]),
    ).toEqual([[QUESTION, "I would add a short first-week checklist."]]);
  });

  it("gives nothing for one Paul turned down", async () => {
    const filed = await fileAnswerDraft(db, forThisApplication());
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "reject",
      reason: "not this",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    await later();
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([]);
  });
});

describe("an approved answer wakes every application stopped for Paul (NS-422)", () => {
  // Another queued application for the same candidate, on its own job.
  async function otherApplication(): Promise<string> {
    const [co] = await db.select({ id: schema.company.id }).from(schema.company).limit(1);
    const [j] = await db
      .insert(schema.job)
      .values({
        candidateId,
        companyId: co?.id ?? null,
        title: "Platform Engineer",
        url: "https://jobs.example.com/platform-engineer",
      })
      .returning();
    if (!j) throw new Error("no job");
    const [a] = await db
      .insert(schema.application)
      .values({ candidateId, jobId: j.id, status: "queued" })
      .returning();
    if (!a) throw new Error("no application");
    return a.id;
  }
  const stopped = (id: string, reason = "no_bank_answer", basis = "b") =>
    recordPackageNeedsHuman(db, {
      candidateId,
      applicationId: id,
      reasons: { [reason]: 1 },
      basis: basis.repeat(64),
    });
  const keyOf = async (id: string) =>
    (await readPipelineWork(db, candidateId)).toPrepare.find((p) => p.applicationId === id)
      ?.resumeKey;

  it("wakes another stopped application once the shared answer's approval takes effect", async () => {
    const other = await otherApplication();
    await stopped(other);
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    const before = await keyOf(other);
    await later();
    expect([before, await keyOf(other)]).toEqual([undefined, decisionId]);
  });

  it("leaves an application whose newest stop isn't waiting on an answer alone", async () => {
    const other = await otherApplication();
    await stopped(other);
    await stopped(other, "no_contact", "c");
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    await later();
    expect(await keyOf(other)).toBeUndefined();
  });

  it("leaves an application that never stopped for Paul alone", async () => {
    const other = await otherApplication();
    const filed = await fileAnswerDraft(db, draft());
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    await later();
    expect(await keyOf(other)).toBeUndefined();
  });

  it("never wakes another application for an answer to one application's own question", async () => {
    const other = await otherApplication();
    await stopped(other);
    const filed = await fileAnswerDraft(
      db,
      draft({
        canonicalId: "field-0123456789abcdef",
        kind: "this_application",
        question: "What would you build in your first month here?",
      } as Partial<AnswerDraftInput>),
    );
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    await later();
    expect(await keyOf(other)).toBeUndefined();
  });
});

it("reads the exact answer decision separately from its undo window", async () => {
  const input = draft();
  const filed = await fileAnswerDraft(db, input);
  if (!filed.ok) throw new Error("fixture refused");
  expect((await readApplicationAnswerDrafts(db, candidateId, applicationId))[0]).toMatchObject({
    requestId: filed.value.requestId,
    approved: false,
    decisionId: null,
    effectiveAt: null,
    effective: false,
  });
  expect(
    await reviewApplicationAnswer(db, {
      ...input,
      requestId: filed.value.requestId,
      text: input.shortText,
    }),
  ).toBe(true);
  const [saved] = await readApplicationAnswerDrafts(db, candidateId, applicationId);
  expect(saved).toMatchObject({
    requestId: filed.value.requestId,
    approved: true,
    effectiveAt: new Date(T0.getTime() + 120_000),
    effective: false,
  });
  expect(saved?.decisionId).toBeTruthy();
  await later();
  expect((await readApplicationAnswerDrafts(db, candidateId, applicationId))[0]).toMatchObject({
    requestId: filed.value.requestId,
    decisionId: saved?.decisionId,
    effective: true,
    effectiveAt: saved?.effectiveAt,
  });
});
