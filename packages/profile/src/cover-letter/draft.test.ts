import type { CallRecord, LlmGateway, LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "../answer/evidence.js";
import { draftCoverLetter } from "./draft.js";
import type { CoverLetterInput } from "./route.js";
import type { CoverLetterDraft } from "./schema.js";

// Synthetic posting lines and evidence (the repo is public).
const STORY: EvidenceItem = {
  id: "story-1",
  kind: "story",
  text: "Moving payments to Postgres. The payments service ran on one MySQL server. I planned the move to Postgres with zero downtime. Checkout errors fell by 40%.",
  checkText:
    "The payments service ran on one MySQL server. I planned the move to Postgres with zero downtime. Checkout errors fell by 40%.",
};
const UNRELATED: EvidenceItem = {
  id: "atom-9",
  kind: "atom",
  text: "Taught a weekend pottery class.",
};
const REQUIREMENTS = ["Experience with Postgres", "Payments background"];

const record: CallRecord = {
  route: "cover-letter",
  promptId: "cover-letter",
  promptVersion: 1,
  modelRequested: "claude-opus-5-5",
  modelServed: "claude-opus-5-5",
  effort: "medium",
  inputTokens: 900,
  outputTokens: 300,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 2500,
  costUsd: 0.01,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};

const good: CoverLetterDraft = {
  paragraphs: [
    {
      sentences: [
        {
          text: "I planned the move to Postgres with zero downtime, and checkout errors fell by 40%.",
          cites: [
            { id: "story-1", quote: "I planned the move to Postgres with zero downtime." },
            { id: "story-1", quote: "Checkout errors fell by 40%." },
          ],
        },
      ],
    },
  ],
  followUps: [],
};

// A gateway that answers with one outcome and keeps each input, or refuses to be called.
function gatewayAnswering(outcome: LlmOutcome<CoverLetterDraft> | null) {
  const inputs: CoverLetterInput[] = [];
  const gateway: LlmGateway = {
    async call<I, O>(_route: unknown, input: I): Promise<LlmOutcome<O>> {
      inputs.push(input as unknown as CoverLetterInput);
      if (!outcome) throw new Error("unexpected model call");
      return outcome as unknown as LlmOutcome<O>;
    },
  };
  return { gateway, inputs };
}

const request = { requirements: REQUIREMENTS, voiceGuide: "", items: [UNRELATED, STORY] };

describe("draftCoverLetter", () => {
  it("is off by default: it calls nothing and says so", async () => {
    const { gateway } = gatewayAnswering(null);
    expect(await draftCoverLetter({ gateway }, request)).toEqual({ kind: "off" });
  });

  it("sends only the evidence that meets the job's requirements", async () => {
    const { gateway, inputs } = gatewayAnswering({ kind: "Ok", output: good, record });
    await draftCoverLetter({ gateway, enabled: true }, request);
    expect(inputs.map((i) => [i.requirements, i.evidence.map((e) => e.id)])).toEqual([
      [REQUIREMENTS, ["story-1"]],
    ]);
  });

  it("returns a draft that passes the check, with the evidence it was given", async () => {
    const { gateway } = gatewayAnswering({ kind: "Ok", output: good, record });
    expect(await draftCoverLetter({ gateway, enabled: true }, request)).toEqual({
      kind: "drafted",
      draft: good,
      evidence: ["story-1"],
      record,
    });
  });

  it("never returns a draft that fails the check: it needs Paul instead", async () => {
    const bad: CoverLetterDraft = {
      paragraphs: [
        {
          sentences: [
            {
              text: "Checkout errors fell by 60%.",
              cites: [{ id: "story-1", quote: "Checkout errors fell by 40%." }],
            },
          ],
        },
      ],
      followUps: [],
    };
    const { gateway } = gatewayAnswering({ kind: "Ok", output: bad, record });
    expect(await draftCoverLetter({ gateway, enabled: true }, request)).toEqual({
      kind: "needs_human",
      reason: "provenance",
      failures: [{ sentence: 0, problem: "number at word 4 is not in its quotes" }],
      record,
    });
  });

  it("holds the body to the caller's limit", async () => {
    const { gateway } = gatewayAnswering({ kind: "Ok", output: good, record });
    expect(await draftCoverLetter({ gateway, enabled: true }, { ...request, limit: 20 })).toEqual({
      kind: "needs_human",
      reason: "provenance",
      failures: [{ sentence: null, problem: "longer than the limit of 20 characters" }],
      record,
    });
  });

  it("needs Paul when the draft keeps a phrase he deletes, naming it by place only", async () => {
    const { gateway } = gatewayAnswering({ kind: "Ok", output: good, record });
    expect(
      await draftCoverLetter({ gateway, enabled: true }, { ...request, avoid: ["zero downtime"] }),
    ).toEqual({
      kind: "needs_human",
      reason: "voice",
      failures: [{ sentence: null, problem: "avoided phrase 0 is in the draft" }],
      record,
    });
  });

  it("needs Paul when the model refuses, is cut off or answers out of shape", async () => {
    const outcomes: LlmOutcome<CoverLetterDraft>[] = [
      { kind: "Refused", category: null, record },
      { kind: "Truncated", record },
      { kind: "InvalidOutput", reason: "schema", fields: ["paragraphs"], record },
    ];
    const reasons = [];
    for (const outcome of outcomes) {
      const { gateway } = gatewayAnswering(outcome);
      const result = await draftCoverLetter({ gateway, enabled: true }, request);
      reasons.push(result.kind === "needs_human" ? result.reason : result.kind);
    }
    expect(reasons).toEqual(["refused", "truncated", "invalid_output"]);
  });

  it("needs Paul without a model call when nothing of his meets the requirements", async () => {
    const { gateway } = gatewayAnswering(null);
    expect(
      await draftCoverLetter({ gateway, enabled: true }, { ...request, items: [UNRELATED] }),
    ).toEqual({ kind: "needs_human", reason: "no_evidence", failures: [], record: null });
  });

  it("needs Paul without a model call when no requirement line is usable", async () => {
    const { gateway } = gatewayAnswering(null);
    expect(
      await draftCoverLetter(
        { gateway, enabled: true },
        { ...request, requirements: ["", "Postgres\u200b"] },
      ),
    ).toEqual({ kind: "needs_human", reason: "no_requirements", failures: [], record: null });
  });
});
