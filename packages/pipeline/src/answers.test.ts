import type { AnswerDraftInput, AnswerDraftKey } from "@northstar/db";
import type { DraftRequest, DraftResult } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import {
  type AnswerDrafterPorts,
  answerIdFor,
  bankApprovedDrafts,
  draftMissingAnswers,
  MAX_DRAFTS_PER_RUN,
} from "./answers.js";
import { type DraftableQuestion, fieldAnswerId } from "./assemble.js";

// The answer drafter and banker (NS-281 slice 3c) over fakes. Synthetic text and invented ids.

const APP = "00000000-0000-4000-8000-0000000000a1";
const STORY = "00000000-0000-4000-8000-0000000000b1";
const ATOM = "00000000-0000-4000-8000-0000000000c1";
const question = (
  canonicalId: string,
  fieldName = `question_${canonicalId}`,
): DraftableQuestion => ({
  fieldName,
  canonicalId,
  confidence: 0.9,
  question: "Why do you want to work at the company?",
  maxLength: 500,
});

const drafted = (followUps: string[] = []): DraftResult =>
  ({
    kind: "drafted",
    draft: {
      sentences: [
        {
          text: "I led a billing migration.",
          cites: [{ id: STORY, quote: "led a billing migration" }],
        },
        { text: "I cut costs by a third.", cites: [{ id: ATOM, quote: "cut costs by a third" }] },
      ],
      followUps,
    },
    evidence: [STORY, ATOM],
    record: null,
  }) as unknown as DraftResult;

function fakes(over: Partial<AnswerDrafterPorts> = {}) {
  const filed: Omit<AnswerDraftInput, "candidateId">[] = [];
  const asked: DraftRequest[] = [];
  let evidenceReads = 0;
  const ports: AnswerDrafterPorts = {
    keys: async () => [],
    evidence: async () => {
      evidenceReads += 1;
      return {
        items: [
          { id: STORY, kind: "story", text: "Billing. I led a billing migration." },
          { id: ATOM, kind: "atom", text: "Cut costs by a third." },
        ],
        voiceGuide: "Short sentences.",
        avoid: ["synergy"],
      };
    },
    draft: async (request) => {
      asked.push(request);
      return drafted();
    },
    file: async (input) => {
      filed.push(input);
      return {
        ok: true,
        value: { requestId: "r", decision: null, replayed: false, stored: true } as never,
      };
    },
    ...over,
  };
  return { ports, filed, asked, evidenceReads: () => evidenceReads };
}

describe("draftMissingAnswers", () => {
  it("files one checked draft per question, citing its stories and atoms apart", async () => {
    const f = fakes();
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company")],
    });
    expect([report.filed, f.filed, f.asked]).toEqual([
      1,
      [
        {
          answerId: answerIdFor(APP, "why-this-company"),
          applicationId: APP,
          fieldName: "question_why-this-company",
          canonicalId: "why-this-company",
          kind: "company_specific",
          shortText: "I led a billing migration. I cut costs by a third.",
          longText: null,
          confidence: 0.9,
          storyIds: [STORY],
          atomIds: [ATOM],
          grounding: (drafted() as Extract<DraftResult, { kind: "drafted" }>).draft,
        },
      ],
      [
        {
          question: "Why do you want to work at the company?",
          limit: 500,
          voiceGuide: "Short sentences.",
          avoid: ["synergy"],
          items: expect.any(Array),
        },
      ],
    ]);
  });

  it("drafts nothing and reads nothing while the route is off", async () => {
    const f = fakes({ draft: async () => ({ kind: "off" }) });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role")],
    });
    expect([report.off, report.filed, f.filed.length]).toEqual([true, 0, 0]);
  });

  it("never drafts again for an application's question, nor one an open draft answers", async () => {
    const keys: AnswerDraftKey[] = [
      { applicationId: APP, canonicalId: "why-this-company", open: false },
      {
        applicationId: "00000000-0000-4000-8000-0000000000a2",
        canonicalId: "strengths",
        open: true,
      },
      {
        applicationId: "00000000-0000-4000-8000-0000000000a2",
        canonicalId: "conflict",
        open: false,
      },
    ];
    const f = fakes({ keys: async () => keys });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("strengths"), question("conflict")],
    });
    expect([report.alreadyDrafted, report.filed, f.filed.map((d) => d.canonicalId)]).toEqual([
      2,
      1,
      ["conflict"],
    ]);
  });

  it("files a question asked twice on one form once", async () => {
    const f = fakes();
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company", "q1"), question("why-this-company", "q2")],
    });
    expect([report.filed, report.alreadyDrafted, f.asked.length]).toEqual([1, 1, 1]);
  });

  it("makes at most MAX_DRAFTS_PER_RUN model calls a run", async () => {
    const f = fakes();
    const ids = ["about-yourself", "challenging-project", "accomplishment", "conflict", "failure"];
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: ids.map((id) => question(id)),
    });
    expect([report.filed, f.asked.length]).toEqual([MAX_DRAFTS_PER_RUN, MAX_DRAFTS_PER_RUN]);
  });

  it("files nothing for a draft that needs Paul, or one with questions for him", async () => {
    const results: DraftResult[] = [
      { kind: "needs_human", reason: "provenance", failures: [], record: null },
      drafted(["Which team was it?"]),
    ];
    const f = fakes({ draft: async () => results.shift() ?? { kind: "off" } });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role")],
    });
    expect([report.needsHuman, f.filed.length]).toEqual([{ provenance: 1, follow_ups: 1 }, 0]);
  });

  it("stops drafting when a call is held back, and when one fails, without throwing", async () => {
    const held = Object.assign(new Error("held"), { name: "HeldBack" });
    const heldBack = fakes({
      draft: async () => {
        throw held;
      },
    });
    const failed = fakes({
      draft: async () => {
        throw new TypeError("socket");
      },
    });
    const two = [question("why-this-company"), question("why-this-role")];
    const a = await draftMissingAnswers(heldBack.ports, { applicationId: APP, questions: two });
    const b = await draftMissingAnswers(failed.ports, { applicationId: APP, questions: two });
    expect([a.stoppedBy, a.filed, b.stoppedBy, b.filed]).toEqual(["held_back", 0, "failed", 0]);
  });

  it("counts a filing the Gate refuses by its kind", async () => {
    const f = fakes({
      file: async () => ({ ok: false, error: { kind: "SubjectOpen" } as never }),
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company")],
    });
    expect([report.filed, report.refused]).toEqual([0, { SubjectOpen: 1 }]);
  });

  it("reads nothing when there is nothing to draft", async () => {
    const f = fakes({
      keys: async () => {
        throw new Error("should not read");
      },
    });
    const report = await draftMissingAnswers(f.ports, { applicationId: APP, questions: [] });
    expect([report.filed, f.evidenceReads()]).toEqual([0, 0]);
  });
});

describe("draftMissingAnswers within one run", () => {
  it("asks a question once a run even when its first draft needs Paul", async () => {
    const f = fakes({
      draft: async (request) => {
        f.asked.push(request);
        return { kind: "needs_human", reason: "provenance", failures: [], record: {} as never };
      },
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company", "q1"), question("why-this-company", "q2")],
    });
    expect([f.asked.length, report.needsHuman, report.alreadyDrafted]).toEqual([
      1,
      { provenance: 1 },
      1,
    ]);
  });

  it("doesn't count a question with no evidence toward the cap: no model call was made", async () => {
    const f = fakes({
      draft: async (request) => {
        f.asked.push(request);
        return f.asked.length <= MAX_DRAFTS_PER_RUN
          ? { kind: "needs_human", reason: "no_evidence", failures: [], record: null }
          : drafted();
      },
    });
    const ids = ["about-yourself", "challenging-project", "accomplishment", "conflict"];
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: ids.map((id) => question(id)),
    });
    expect([report.needsHuman, report.filed]).toEqual([{ no_evidence: MAX_DRAFTS_PER_RUN }, 1]);
  });
});

describe("draftMissingAnswers' outcomes and budget", () => {
  it("names each question it gave up on by answer id and reason, never by text", async () => {
    const results: DraftResult[] = [
      { kind: "needs_human", reason: "provenance", failures: [], record: {} as never },
      drafted(["Which team?"]),
      drafted(),
    ];
    const f = fakes({
      draft: async () => results.shift() ?? { kind: "off" },
      file: async () => ({ ok: false, error: { kind: "SubjectOpen" } as never }),
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role"), question("strengths")],
    });
    expect(report.gaveUp).toEqual([
      { answerId: answerIdFor(APP, "why-this-company"), reason: "provenance" },
      { answerId: answerIdFor(APP, "why-this-role"), reason: "follow_ups" },
      { answerId: answerIdFor(APP, "strengths"), reason: "answer_refused" },
    ]);
  });

  it("makes no more calls than the caller's budget, and none for a budget of 0", async () => {
    const one = fakes();
    const none = fakes();
    const ids = ["about-yourself", "challenging-project", "accomplishment"];
    await draftMissingAnswers(one.ports, {
      applicationId: APP,
      questions: ids.map((id) => question(id)),
      maxCalls: 1,
    });
    await draftMissingAnswers(none.ports, {
      applicationId: APP,
      questions: ids.map((id) => question(id)),
      maxCalls: 0,
    });
    expect([one.asked.length, none.asked.length, none.evidenceReads()]).toEqual([1, 0, 0]);
  });
});

describe("draftMissingAnswers when another run filed first", () => {
  it("counts a question whose request is already open as drafted, with no letter", async () => {
    const f = fakes({
      file: async () => ({ ok: false, error: { kind: "SubjectAlreadyRequested" } as never }),
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company")],
    });
    expect([report.alreadyDrafted, report.refused, report.gaveUp]).toEqual([1, {}, []]);
  });
});

describe("draftMissingAnswers when storing a draft fails", () => {
  it("names the question as file_failed and goes on, never throwing", async () => {
    let n = 0;
    const f = fakes({
      file: async () => {
        n++;
        if (n === 1) throw new Error("connection lost");
        return {
          ok: true,
          value: { requestId: "r", decision: null, replayed: false, stored: true } as never,
        };
      },
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role")],
    });
    expect([report.gaveUp, report.filed]).toEqual([
      [{ answerId: answerIdFor(APP, "why-this-company"), reason: "file_failed" }],
      1,
    ]);
  });
});

describe("draftMissingAnswers when the model refuses a request (NS-357)", () => {
  it("gives up on that question as model_refused and stops the run there", async () => {
    const refusal = new Error("refused");
    const f = fakes({
      draft: async (request) => {
        f.asked.push(request);
        throw refusal;
      },
      isRefusal: (error) => error === refusal,
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role")],
    });
    expect([
      report.gaveUp,
      report.needsHuman,
      report.filed,
      report.stoppedBy,
      f.asked.length,
    ]).toEqual([
      [{ answerId: answerIdFor(APP, "why-this-company"), reason: "model_refused" }],
      { model_refused: 1 },
      0,
      "refused",
      1,
    ]);
  });

  it("still stops on any other error, with no letter", async () => {
    const f = fakes({
      draft: async () => {
        throw new TypeError("socket");
      },
      isRefusal: () => false,
    });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [question("why-this-company"), question("why-this-role")],
    });
    expect([report.gaveUp, report.stoppedBy]).toEqual([[], "failed"]);
  });
});

describe("answerIdFor", () => {
  it("gives the same uuid for the same application and question, and another for another", () => {
    const a = answerIdFor(APP, "why-this-company");
    expect([
      a === answerIdFor(APP, "why-this-company"),
      a === answerIdFor(APP, "why-this-role"),
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a),
    ]).toEqual([true, false, true]);
  });
});

describe("bankApprovedDrafts", () => {
  it("banks each approved draft, counts refusals and failures, and goes on past them", async () => {
    const approved = ["a", "b", "c", "d"].map((x) => ({ requestId: x, decisionId: `d-${x}` }));
    const report = await bankApprovedDrafts({
      approved: async () => approved,
      bank: async (d) => {
        if (d.requestId === "a")
          return { ok: true, value: { answerId: "x", version: 1, saved: true } };
        if (d.requestId === "b")
          return { ok: true, value: { answerId: "y", version: 1, saved: false } };
        if (d.requestId === "c") return { ok: false, error: { kind: "Withdrawn" } as never };
        throw new Error("bank_answer save failed");
      },
    });
    expect(report).toEqual({ banked: 1, refused: { Withdrawn: 1 }, failed: 1 });
  });
});

describe("draftMissingAnswers for this application only (NS-374 item 10)", () => {
  const EMPLOYERS = "What would you change about our onboarding flow?";
  const fieldQuestion = (fieldName = "question_77"): DraftableQuestion => ({
    fieldName,
    canonicalId: fieldAnswerId(fieldName, EMPLOYERS),
    confidence: 0,
    question: EMPLOYERS,
    maxLength: 500,
    thisApplication: true,
  });

  it("drafts in the employer's words and files the answer for this application, with its question", async () => {
    const f = fakes();
    await draftMissingAnswers(f.ports, { applicationId: APP, questions: [fieldQuestion()] });
    expect([
      f.asked.map((a) => a.question),
      f.filed.map((d) => [d.kind, d.question, d.canonicalId]),
    ]).toEqual([
      [EMPLOYERS],
      [["this_application", EMPLOYERS, fieldAnswerId("question_77", EMPLOYERS)]],
    ]);
  });

  it("isn't held back by another application's open draft for a field of the same name", async () => {
    const keys: AnswerDraftKey[] = [
      {
        applicationId: "00000000-0000-4000-8000-0000000000a2",
        canonicalId: fieldAnswerId("question_77", EMPLOYERS),
        open: true,
      },
    ];
    const f = fakes({ keys: async () => keys });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [fieldQuestion()],
    });
    expect([report.alreadyDrafted, report.filed]).toEqual([0, 1]);
  });

  it("never drafts this application's field twice", async () => {
    const keys: AnswerDraftKey[] = [
      { applicationId: APP, canonicalId: fieldAnswerId("question_77", EMPLOYERS), open: false },
    ];
    const f = fakes({ keys: async () => keys });
    const report = await draftMissingAnswers(f.ports, {
      applicationId: APP,
      questions: [fieldQuestion()],
    });
    expect([report.alreadyDrafted, report.filed]).toEqual([1, 0]);
  });
});
