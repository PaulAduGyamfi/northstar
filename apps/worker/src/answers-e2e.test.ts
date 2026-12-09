import {
  type Db,
  decideApprovals,
  listOpenDeadLetters,
  listPendingApprovals,
  readAnswerDraft,
  readBankAnswer,
  readDeadLetterKeys,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { LlmTransportError, type MessagesClient } from "@northstar/llm";
import type { DraftableQuestion } from "@northstar/pipeline";
import { type DraftRequest, type DraftResult, draftAnswer } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAnswerDrafts } from "./activities/answers.js";
import { answerDraftPorts, pipelinePorts } from "./wiring.js";

// The answer-draft loop on PGlite (NS-281 slice 3c-2): a question the bank can't answer is drafted
// (a fake model call, never the Claude API), filed with the Gate, waits for Paul, and once he
// approves it the package step's banking stores it, so the next package reuses it. Synthetic text.

const T0 = new Date("2026-11-28T06:00:00.000Z");
const AFTER_UNDO = new Date(T0.getTime() + 3 * 60 * 1000);
const ANSWER = "I want to build the tools I used to wish I had.";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, T0);
});
afterEach(() => close());

const WHY: DraftableQuestion = {
  fieldName: "question_2",
  canonicalId: "why-this-company",
  confidence: 0.9,
  question: "Why do you want to work at the company?",
  maxLength: null,
};

// A drafted answer with no citations: the fake stands in for draftAnswer, which checks provenance.
const fakeDraft = (asked: DraftRequest[]) => () => async (request: DraftRequest) => {
  asked.push(request);
  return {
    kind: "drafted",
    draft: { sentences: [{ text: ANSWER, cites: [{ id: "x", quote: "x" }] }], followUps: [] },
    evidence: [],
    record: {},
  } as unknown as DraftResult;
};

const config = {
  on: true as const,
  llm: { apiKey: "test-key" },
  budget: { dailyUsd: null, monthlyUsd: null },
};

describe("the answer-draft loop", () => {
  it("files a draft for Paul, banks it once he approves it, and never drafts it again", async () => {
    const asked: DraftRequest[] = [];
    const step = answerDraftPorts(db, config, { draftWith: fakeDraft(asked) });
    const first = await runAnswerDrafts(step, { candidateId, applicationId, questions: [WHY] });
    const pending = await listPendingApprovals(db, candidateId);
    const requestId = pending[0]?.requestId ?? "";
    const stored = await readAnswerDraft(db, candidateId, requestId);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requestId],
      decision: "approve",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    await setGateClock(db, AFTER_UNDO);
    const ports = pipelinePorts(db, () => {
      throw new Error("no Temporal in this test");
    });
    const banked = await ports.bankAnswers(candidateId);
    const again = await runAnswerDrafts(step, { candidateId, applicationId, questions: [WHY] });
    expect([
      first.kind === "drafted" && first.report.filed,
      pending.map((p) => p.kind),
      stored?.shortText,
      banked,
      (await readBankAnswer(db, candidateId, "why-this-company"))?.shortText,
      again.kind === "drafted" && again.report.alreadyDrafted,
      asked.length,
    ]).toEqual([1, ["answer"], ANSWER, { banked: 1, refused: {}, failed: 0 }, ANSWER, 1, 1]);
  });
});

describe("the answer-draft step's real gateway", () => {
  it("makes no model call, files nothing and records no letter while agent:answer-draft is off", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:answer-draft",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!switched.ok) throw new Error(switched.error.kind);
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("the client must not be called");
      },
    };
    // The real draftAnswer and gateway, given one evidence item so it would otherwise call.
    const step = answerDraftPorts(db, config, {
      client,
      draftWith: (gateway) => (request) =>
        draftAnswer(
          { gateway, enabled: true },
          { ...request, items: [{ id: "s1", kind: "story", text: "Why I want to work here." }] },
        ),
    });
    const result = await runAnswerDrafts(step, { candidateId, applicationId, questions: [WHY] });
    expect([
      result.kind === "drafted" && result.report.stoppedBy,
      calls,
      (await listPendingApprovals(db, candidateId)).length,
      await readDeadLetterKeys(db, candidateId, "pipeline.answer_draft"),
    ]).toEqual(["held_back", 0, 0, []]);
  });
});

describe("the answer-draft step when Claude refuses a request (NS-357)", () => {
  it("records one model_refused letter for the question through the worker's own wiring", async () => {
    const step = answerDraftPorts(db, config, {
      draftWith: () => async () => {
        throw new LlmTransportError({ status: 400, retryable: false });
      },
    });
    const run = await runAnswerDrafts(step, { candidateId, applicationId, questions: [WHY] });
    const letters = await listOpenDeadLetters(db, candidateId, "pipeline.answer_draft");
    expect([
      run.kind === "drafted" && run.report.stoppedBy,
      letters.map((l) => l.reasonCode),
    ]).toEqual(["refused", ["model_refused"]]);
  });
});
