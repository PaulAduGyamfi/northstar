import { CandidateId } from "@northstar/domain";
import type { AnswerDrafterPorts, DraftableQuestion } from "@northstar/pipeline";
import { answerIdFor } from "@northstar/pipeline";
import type { DraftResult } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import {
  type AnswerDraftStepPorts,
  bankSpanAttributes,
  draftSpanAttributes,
  letterState,
  MAX_ANSWER_DRAFT_CALLS_PER_DAY,
  runAnswerDrafts,
} from "./answers.js";

// The job pipeline's answer-draft step (NS-281 slice 3c-2) over fakes. Synthetic ids only.

const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-0000000000c0");
const APP = "00000000-0000-4000-8000-0000000000a1";
const STORY = "00000000-0000-4000-8000-0000000000b1";
const q = (canonicalId: string): DraftableQuestion => ({
  fieldName: `question_${canonicalId}`,
  canonicalId,
  confidence: 0.9,
  question: "Why do you want to work at the company?",
  maxLength: null,
});
const drafted = {
  kind: "drafted",
  draft: {
    sentences: [{ text: "I led a migration.", cites: [{ id: STORY, quote: "led a migration" }] }],
    followUps: [],
  },
  evidence: [STORY],
  record: {},
} as unknown as DraftResult;

type Letter = Parameters<AnswerDraftStepPorts["recordLetter"]>[0];

function fakes(over: {
  callsToday?: number;
  letters?: Awaited<ReturnType<AnswerDraftStepPorts["letters"]>>;
  draft?: () => Promise<DraftResult>;
}) {
  const letters: Letter[] = [];
  const asked: string[] = [];
  const drafter: AnswerDrafterPorts = {
    keys: async () => [],
    evidence: async () => ({
      items: [{ id: STORY, kind: "story", text: "I led a migration." }],
      voiceGuide: "",
      avoid: [],
    }),
    draft: async (request) => {
      asked.push(request.question);
      return over.draft ? over.draft() : drafted;
    },
    file: async () => ({
      ok: true,
      value: { requestId: "r", decision: null, replayed: false, stored: true } as never,
    }),
  };
  const ports: AnswerDraftStepPorts = {
    callsToday: async () => over.callsToday ?? 0,
    letters: async () => over.letters ?? [],
    recordLetter: async (letter) => {
      letters.push(letter);
    },
    drafter: () => drafter,
  };
  return { ports, letters, asked };
}

const run = (ports: AnswerDraftStepPorts, questions: DraftableQuestion[]) =>
  runAnswerDrafts(ports, { candidateId: CANDIDATE, applicationId: APP, questions });

describe("runAnswerDrafts", () => {
  it("drafts and files what a stopped package left", async () => {
    const f = fakes({});
    const result = await run(f.ports, [q("why-this-company")]);
    expect([result.kind === "drafted" && result.report.filed, f.letters]).toEqual([1, []]);
  });

  it("records a letter for each question it gave up on, keyed by its answer id", async () => {
    const f = fakes({
      draft: async () => ({
        kind: "needs_human",
        reason: "provenance",
        failures: [],
        record: null,
      }),
    });
    await run(f.ports, [q("why-this-company")]);
    expect(f.letters).toEqual([
      {
        candidateId: CANDIDATE,
        applicationId: APP,
        reasonCode: "provenance",
        idempotencyKey: `pipeline.answer_draft:${answerIdFor(APP, "why-this-company")}:1`,
      },
    ]);
  });

  it("passes over a lettered question until Paul retries it, then gives the next letter its own key", async () => {
    const id = answerIdFor(APP, "why-this-company");
    const open = fakes({
      letters: [{ idempotencyKey: `pipeline.answer_draft:${id}:1`, action: null }],
    });
    const retried = fakes({
      letters: [{ idempotencyKey: `pipeline.answer_draft:${id}:1`, action: "retry" }],
      draft: async () => ({ kind: "needs_human", reason: "voice", failures: [], record: null }),
    });
    const passed = await run(open.ports, [q("why-this-company")]);
    await run(retried.ports, [q("why-this-company")]);
    expect([
      passed,
      open.asked.length,
      retried.asked.length,
      retried.letters.map((l) => l.idempotencyKey),
    ]).toEqual([{ kind: "nothing_to_draft" }, 0, 1, [`pipeline.answer_draft:${id}:2`]]);
  });

  it("makes no model call once the day's cap is reached, and only what is left of it otherwise", async () => {
    const full = fakes({ callsToday: MAX_ANSWER_DRAFT_CALLS_PER_DAY });
    const oneLeft = fakes({ callsToday: MAX_ANSWER_DRAFT_CALLS_PER_DAY - 1 });
    const three = [q("about-yourself"), q("conflict"), q("failure")];
    const capped = await run(full.ports, three);
    await run(oneLeft.ports, three);
    expect([capped, full.asked.length, oneLeft.asked.length]).toEqual([
      { kind: "daily_cap_reached" },
      0,
      1,
    ]);
  });
});

describe("letterState", () => {
  it("passes over an answer whose newest letter isn't a Retry, and counts each answer's letters", () => {
    const state = letterState([
      { idempotencyKey: "pipeline.answer_draft:a:1", action: "retry" },
      { idempotencyKey: "pipeline.answer_draft:a:2", action: null },
      { idempotencyKey: "pipeline.answer_draft:b:1", action: "skip" },
      { idempotencyKey: "pipeline.answer_draft:c:1", action: "retry" },
      { idempotencyKey: "pipeline.job:a:1", action: null },
    ]);
    expect([[...state.passOver].sort(), Object.fromEntries(state.count)]).toEqual([
      ["a", "b"],
      { a: 2, b: 1, c: 1 },
    ]);
  });
});

describe("the answer step's span attributes", () => {
  it("hold the outcome, counts and reason codes only", () => {
    expect([
      draftSpanAttributes({ kind: "daily_cap_reached" }),
      draftSpanAttributes({
        kind: "drafted",
        report: {
          off: false,
          filed: 1,
          alreadyDrafted: 2,
          needsHuman: { provenance: 1, follow_ups: 1 },
          refused: {},
          gaveUp: [
            { answerId: "a", reason: "provenance" },
            { answerId: "b", reason: "follow_ups" },
          ],
          stoppedBy: "held_back",
        },
      }),
      bankSpanAttributes({ banked: 2, refused: { Withdrawn: 1 }, failed: 0 }),
    ]).toEqual([
      { "northstar.answers.outcome": "daily_cap_reached" },
      {
        "northstar.answers.outcome": "held_back",
        "northstar.answers.filed": 1,
        "northstar.answers.already_drafted": 2,
        "northstar.answers.needs_human": 2,
        "northstar.answers.refused": 0,
        "northstar.answers.gave_up": 2,
        "northstar.answers.reasons": "follow_ups,provenance",
      },
      {
        "northstar.answers.banked": 2,
        "northstar.answers.bank_refused": 1,
        "northstar.answers.bank_refusals": "Withdrawn",
        "northstar.answers.bank_failed": 0,
      },
    ]);
  });
});
