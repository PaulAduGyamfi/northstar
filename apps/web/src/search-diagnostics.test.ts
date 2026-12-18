import { describe, expect, it } from "vitest";
import {
  channelRows,
  type DiagnosticsView,
  diagnosisLine,
  evidenceLine,
  ideaRows,
  knockoutLine,
  stageRows,
  stepLine,
  stepName,
  tooNewLine,
} from "./search-diagnostics";

// Search diagnostics' words (NS-509). Synthetic numbers only.
const step = (
  key: string,
  over: Partial<DiagnosticsView["steps"][number]> = {},
): DiagnosticsView["steps"][number] => ({
  key,
  n: 5,
  k: 3,
  rate: null,
  low: null,
  high: null,
  baseline: 0.1,
  status: "insufficient",
  ...over,
});
const base: DiagnosticsView = {
  total: 25,
  tooNew: 0,
  tooNewDays: 14,
  minSample: 20,
  stages: { applied: 25, responded: 5, screen: 3, technical: 1, onsite: 0, offer: 0 },
  steps: [step("applied>responded")],
  leakiest: null,
  latency: { lt24h: 0, d1to7: 0, gt7d: 0, never: 0 },
  fastShare: null,
  knockout: false,
  channels: [],
  hypotheses: [],
  diagnosis: { kind: "none" },
};

describe("search diagnostics words", () => {
  it("names the six stages in order, recruiter screens and onsites apart", () => {
    expect(stageRows(base).map((r) => r.name)).toEqual([
      "Applied",
      "Responded",
      "Recruiter screen",
      "Technical",
      "Onsite",
      "Offer",
    ]);
  });

  it("names a step from its key, and nothing for a key it doesn't know", () => {
    expect([stepName("screen>technical"), stepName("applied>hired")]).toEqual([
      "Recruiter screen to Technical",
      null,
    ]);
  });

  it("says a thin step is too few yet, with its count and the minimum", () => {
    expect(stepLine(step("applied>responded"), 20)).toBe(
      "3 of 5 moved on. Too few yet (fewer than 20).",
    );
  });

  it("gives a measured step its rate, count, likely range and the guess", () => {
    const s = step("applied>responded", { n: 40, k: 2, rate: 0.05, low: 0.014, high: 0.165 });
    expect(stepLine(s, 20)).toBe("5% moved on (2 of 40, likely 1–17%). A rough guess is 10%.");
  });

  it("shows the knockout note only when the API says so", () => {
    expect(knockoutLine({ ...base, knockout: true, fastShare: 0.3 })).toBe(
      "30% of the noes came within a day. That often means a screening question or a filter said no, not a person.",
    );
    expect(knockoutLine({ ...base, knockout: false, fastShare: 0.6 })).toBeNull();
  });

  it("says how many recent applications are left out of the rates", () => {
    expect([tooNewLine(base), tooNewLine({ ...base, tooNew: 1 })]).toEqual([
      null,
      "1 recent application is left out of the rates. Each one is under 14 days old and may still hear back.",
    ]);
  });

  it("words each channel, too few yet under the minimum, and leaves out one it doesn't know", () => {
    const d = {
      ...base,
      channels: [
        { channel: "cold", applications: 30, responded: 3 },
        { channel: "referral", applications: 4, responded: 2 },
        { channel: "outreach", applications: 0, responded: 0 },
        { channel: "carrier_pigeon", applications: 9, responded: 9 },
      ],
    };
    expect(channelRows(d).map((r) => [r.name, r.line])).toEqual([
      ["You applied on your own", "3 of 30 heard back (10%)"],
      ["Someone referred you", "2 of 4 heard back, too few yet for a percentage"],
      ["You reached out first", "None yet"],
    ]);
  });

  it("words each kind of evidence, and nothing for a kind it doesn't know", () => {
    expect([
      evidenceLine({ kind: "fast_rejections", fast: 6, timed: 20 }, 20),
      evidenceLine({ kind: "fast_rejections", fast: 1, timed: 3 }, 20),
      evidenceLine({ kind: "cold", cold: 18, known: 20 }, 20),
      evidenceLine({ kind: "steps", steps: ["onsite>offer"], verdict: "leakiest" }, 20),
      evidenceLine({ kind: "facts", mismatches: null }, 20),
      evidenceLine({ kind: "facts", mismatches: 2 }, 20),
      evidenceLine({ kind: "needs", data: "market" }, 20),
      evidenceLine({ kind: "mystery" }, 20),
    ]).toEqual([
      "6 of 20 noes came within a day.",
      "3 timed noes so far. It needs 20.",
      "18 of 20 applications were on your own.",
      "Onsite to Offer: the weakest step, under its guess.",
      "Your past jobs haven't been checked yet.",
      "Your last check found 2 things that differ.",
      "Your own history can't settle this one.",
      null,
    ]);
  });

  it("gives a ruled-out idea no next test and leaves out an idea it doesn't know", () => {
    const d = {
      ...base,
      hypotheses: [
        { id: "H6", status: "weakened", basis: { kind: "cold", cold: 2, known: 20 } },
        { id: "H2", status: "untested", basis: { kind: "fast_rejections", fast: 0, timed: 0 } },
        { id: "H42", status: "supported", basis: { kind: "needs", data: "market" } },
      ],
    };
    expect(ideaRows(d).map((r) => [r.id, r.status, r.next === null])).toEqual([
      ["H6", "Looks unlikely", true],
      ["H2", "Not tested yet", false],
    ]);
  });

  it("names the most likely leak, why and what to test next", () => {
    const d = {
      ...base,
      hypotheses: [{ id: "H11", status: "supported", basis: { kind: "facts", mismatches: 1 } }],
      diagnosis: { kind: "hypothesis", id: "H11" },
    };
    expect(diagnosisLine(d)).toBe(
      "Most likely leak: dates or titles that don't match. Why: Your last check found 1 thing that differs. Next: Check your past jobs in Account and fix any that differ.",
    );
  });

  it("names a weak step when no idea explains it, and says when there's too little to say", () => {
    expect([
      diagnosisLine({ ...base, diagnosis: { kind: "step", step: "applied>responded" } }),
      diagnosisLine(base),
    ]).toEqual([
      "Most likely leak: applied to responded. The cause isn't clear yet. Next: fill the gaps the ideas below still need.",
      "Not enough data yet to name a leak.",
    ]);
  });
});
