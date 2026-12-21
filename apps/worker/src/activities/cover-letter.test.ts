import { CandidateId } from "@northstar/domain";
import type { LetterOutcome } from "@northstar/pipeline";
import { describe, expect, it } from "vitest";
import {
  type CoverLetterStepPorts,
  letterTarget,
  MAX_COVER_LETTER_CALLS_PER_DAY,
  runCoverLetterDraft,
} from "./cover-letter.js";

// The job pipeline's cover-letter step (NS-390 slice 3) on fakes: the daily cap, passing over an
// application Paul hasn't sent back, and a letter when drafting gives up.

const CANDIDATE = CandidateId.parse("11111111-1111-4111-8111-111111111111");
const APP = "22222222-2222-4222-8222-222222222222";

class Refusal extends Error {}

function fakes(options: {
  calls?: number;
  letters?: { idempotencyKey: string; action: "retry" | "skip" | "hand_off" | null }[];
  outcome?: LetterOutcome | Error;
}) {
  const recorded: { reasonCode: string; idempotencyKey: string }[] = [];
  let runs = 0;
  const ports: CoverLetterStepPorts = {
    callsToday: async () => options.calls ?? 0,
    letters: async () => options.letters ?? [],
    recordLetter: async (l) => {
      recorded.push({ reasonCode: l.reasonCode, idempotencyKey: l.idempotencyKey });
    },
    drafter: () => ({}) as never,
    isRefusal: (error) => error instanceof Refusal,
    run: async () => {
      runs++;
      const o = options.outcome ?? { kind: "drafted", saved: true };
      if (o instanceof Error) throw o;
      return o;
    },
  };
  return { ports, recorded, runs: () => runs };
}

const run = (ports: CoverLetterStepPorts) =>
  runCoverLetterDraft(ports, { candidateId: CANDIDATE, applicationId: APP });

describe("runCoverLetterDraft", () => {
  it("drafts and stores a letter, recording no dead letter", async () => {
    const f = fakes({});
    expect([await run(f.ports), f.recorded]).toEqual([{ kind: "drafted", saved: true }, []]);
  });

  it("asks the model nothing once the day's calls are used", async () => {
    const f = fakes({ calls: MAX_COVER_LETTER_CALLS_PER_DAY });
    expect([await run(f.ports), f.runs()]).toEqual([{ kind: "daily_cap_reached" }, 0]);
  });

  it("records a letter with the route's reason when the draft needs Paul", async () => {
    const f = fakes({ outcome: { kind: "needs_human", reason: "provenance" } });
    expect([await run(f.ports), f.recorded]).toEqual([
      { kind: "needs_human", reason: "provenance" },
      [
        {
          reasonCode: "letter_provenance",
          idempotencyKey: `pipeline.cover_letter:${APP}:1`,
        },
      ],
    ]);
  });

  it("passes over an application whose letter Paul hasn't sent back, and drafts once he retries", async () => {
    const key = `pipeline.cover_letter:${APP}:1`;
    const waiting = fakes({ letters: [{ idempotencyKey: key, action: null }] });
    const retried = fakes({
      letters: [{ idempotencyKey: key, action: "retry" }],
      outcome: { kind: "needs_human", reason: "no_evidence" },
    });
    expect([
      await run(waiting.ports),
      waiting.runs(),
      await run(retried.ports),
      retried.recorded.map((r) => r.idempotencyKey),
    ]).toEqual([
      { kind: "passed_over" },
      0,
      { kind: "needs_human", reason: "no_evidence" },
      [`pipeline.cover_letter:${APP}:2`],
    ]);
  });

  it("records a letter when Claude refuses the request, and throws anything else on", async () => {
    const refused = fakes({ outcome: new Refusal("400") });
    const down = fakes({ outcome: new Error("no answer") });
    expect([
      await run(refused.ports),
      refused.recorded.map((r) => r.reasonCode),
      await run(down.ports).catch((e: Error) => e.message),
      down.recorded,
    ]).toEqual([{ kind: "model_refused" }, ["letter_model_refused"], "no answer", []]);
  });

  it("records a letter when a drafted letter couldn't be stored", async () => {
    const f = fakes({ outcome: { kind: "save_failed" } });
    expect([await run(f.ports), f.recorded.map((r) => r.reasonCode)]).toEqual([
      { kind: "save_failed" },
      ["letter_save_failed"],
    ]);
  });
});

describe("letterTarget", () => {
  const description = [
    "About the company",
    "- We build things.",
    "",
    "Required Qualifications",
    "",
    "- Strong Python and SQL.",
    "- Production API experience.",
    "",
    "Nice to Have",
    "- Cloud experience.",
  ].join("\n");

  it("writes the letter for the description's required bullets when a board stored no requirement lines", () => {
    expect(letterTarget({ title: "Engineer", requirements: [], description })).toEqual({
      title: "Engineer",
      requirements: ["Strong Python and SQL.", "Production API experience."],
    });
  });

  it("keeps the stored requirement lines when the board supplied them", () => {
    expect(letterTarget({ title: "Engineer", requirements: ["Go"], description })).toEqual({
      title: "Engineer",
      requirements: ["Go"],
    });
  });

  it("still has nothing to write for when neither the lines nor a requirements heading exist", () => {
    expect(
      letterTarget({ title: null, requirements: [], description: "We are great.\n- Free lunch." }),
    ).toEqual({ title: null, requirements: [] });
    expect(letterTarget(null)).toBeNull();
  });
});
