import { describe, expect, it } from "vitest";
import { sentencesOf, tooHard } from "./readability";
import {
  channelRows,
  DIAGNOSTICS_EMPTY,
  type DiagnosticsView,
  diagnosisLine,
  evidenceLine,
  ideaRows,
  knockoutLine,
  LATENCY_ROWS,
  STEPS_NOTE,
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
    const ctx = { minSample: 20, leakiest: "onsite>offer" };
    expect([
      evidenceLine({ kind: "fast_rejections", fast: 6, timed: 20 }, ctx),
      evidenceLine({ kind: "fast_rejections", fast: 1, timed: 1 }, ctx),
      evidenceLine({ kind: "fast_rejections", fast: 1, timed: 3 }, ctx),
      evidenceLine({ kind: "cold", cold: 18, known: 20 }, ctx),
      evidenceLine({ kind: "cold", cold: 1, known: 1 }, ctx),
      evidenceLine({ kind: "facts", mismatches: null }, ctx),
      evidenceLine({ kind: "facts", mismatches: 1 }, ctx),
      evidenceLine({ kind: "facts", mismatches: 2 }, ctx),
      evidenceLine({ kind: "needs", data: "market" }, ctx),
      evidenceLine({ kind: "mystery" }, ctx),
    ]).toEqual([
      "6 of 20 turn-downs came within a day.",
      "1 turn-down has a date so far. Northstar needs 20.",
      "3 turn-downs have a date so far. Northstar needs 20.",
      "18 of 20 applications were on your own.",
      "1 application says how you applied. Northstar needs 20.",
      "Your past jobs haven't been checked against your resume yet.",
      "The last check of your past jobs found 1 thing that differs.",
      "The last check of your past jobs found 2 things that differ.",
      "Your own history can't settle this one.",
      null,
    ]);
  });

  it("names only the weakest of two interview steps, and calls both steps by one short name", () => {
    const ctx = { minSample: 20, leakiest: "technical>onsite" };
    const keys = ["screen>technical", "technical>onsite"];
    expect([
      evidenceLine({ kind: "steps", steps: keys, verdict: "leakiest" }, ctx),
      evidenceLine({ kind: "steps", steps: keys, verdict: "at_baseline" }, ctx),
      evidenceLine({ kind: "steps", steps: ["responded>screen"], verdict: "unclear" }, ctx),
    ]).toEqual([
      "The weakest step, Technical to Onsite, is under its guess.",
      "Nothing in the interview steps is clearly under its guess.",
      "Not enough data yet on Responded to Recruiter screen, or it isn't the weakest step.",
    ]);
  });

  it("gives a ruled-out idea no next test, links the past jobs idea, and leaves out one it doesn't know", () => {
    const d = {
      ...base,
      hypotheses: [
        { id: "H6", status: "weakened", basis: { kind: "cold", cold: 2, known: 20 } },
        { id: "H11", status: "untested", basis: { kind: "facts", mismatches: null } },
        { id: "H42", status: "supported", basis: { kind: "needs", data: "market" } },
      ],
    };
    expect(ideaRows(d).map((r) => [r.id, r.status, r.next === null, r.link?.href ?? null])).toEqual(
      [
        ["H6", "Looks unlikely", true, null],
        ["H11", "Not tested yet", false, "/settings/facts"],
      ],
    );
  });

  it("names the most likely leak, why and what to test next", () => {
    const d = {
      ...base,
      hypotheses: [{ id: "H11", status: "supported", basis: { kind: "facts", mismatches: 1 } }],
      diagnosis: { kind: "hypothesis", id: "H11" },
    };
    expect(diagnosisLine(d)).toBe(
      "Most likely leak: dates or titles that don't match. The last check of your past jobs found 1 thing that differs. Next: Fix your past jobs in Account. The check itself doesn't run from the app yet.",
    );
  });

  it("falls back to the weakest step when it can't word the idea, and never claims too little data", () => {
    const unknownIdea = { ...base, diagnosis: { kind: "hypothesis", id: "H42" } };
    expect([
      diagnosisLine({ ...unknownIdea, leakiest: "applied>responded" }),
      diagnosisLine(unknownIdea),
    ]).toEqual([
      "Most likely leak: Applied to Responded. The cause isn't clear yet. Next: fill the gaps the ideas below still need.",
      null,
    ]);
  });

  it("names a weak step when no idea explains it, and says when there's too little to say", () => {
    expect([
      diagnosisLine({ ...base, diagnosis: { kind: "step", step: "applied>responded" } }),
      diagnosisLine(base),
    ]).toEqual([
      "Most likely leak: Applied to Responded. The cause isn't clear yet. Next: fill the gaps the ideas below still need.",
      "Not enough data yet to name a leak.",
    ]);
  });

  // Lines built from numbers never pass through the static word scan, so check every one here.
  it("keeps every generated line short and easy to read", () => {
    const ideas = ["H1", "H2", "H3", "H4", "H5", "H6", "H8", "H9", "H10", "H11"];
    const bases = [
      { kind: "needs", data: "posting_dates" },
      { kind: "needs", data: "market" },
      { kind: "fast_rejections", fast: 6, timed: 20 },
      { kind: "fast_rejections", fast: 1, timed: 3 },
      { kind: "cold", cold: 18, known: 20 },
      { kind: "cold", cold: 1, known: 3 },
      { kind: "steps", steps: ["screen>technical", "technical>onsite"], verdict: "leakiest" },
      { kind: "steps", steps: ["screen>technical", "technical>onsite"], verdict: "at_baseline" },
      { kind: "steps", steps: ["responded>screen"], verdict: "unclear" },
      { kind: "facts", mismatches: null },
      { kind: "facts", mismatches: 0 },
      { kind: "facts", mismatches: 3 },
    ];
    const lines: string[] = [];
    for (const id of ideas) {
      for (const basis of bases) {
        const d = {
          ...base,
          leakiest: "technical>onsite",
          hypotheses: [{ id, status: "supported", basis }],
          diagnosis: { kind: "hypothesis", id },
        };
        lines.push(...ideaRows(d).flatMap((r) => [r.title, r.evidence, r.next ?? ""]));
        lines.push(diagnosisLine(d) ?? "");
      }
    }
    for (const key of [
      "applied>responded",
      "responded>screen",
      "screen>technical",
      "technical>onsite",
      "onsite>offer",
    ]) {
      lines.push(diagnosisLine({ ...base, diagnosis: { kind: "step", step: key } }) ?? "");
      lines.push(stepLine(step(key), 20));
      lines.push(stepLine(step(key, { n: 40, k: 2, rate: 0.05, low: 0.014, high: 0.165 }), 20));
    }
    lines.push(
      knockoutLine({ ...base, knockout: true, fastShare: 0.45 }) ?? "",
      tooNewLine({ ...base, tooNew: 3 }) ?? "",
      ...channelRows({
        ...base,
        channels: [
          { channel: "cold", applications: 30, responded: 3 },
          { channel: "referral", applications: 4, responded: 2 },
        ],
      }).flatMap((r) => [r.name, r.line]),
      ...LATENCY_ROWS.map((r) => r.name),
      DIAGNOSTICS_EMPTY,
      STEPS_NOTE,
    );
    const hard = lines.flatMap(sentencesOf).flatMap((s) => {
      const why = tooHard(s);
      return why ? [`${s} (${why})`] : [];
    });
    expect(hard).toEqual([]);
  });
});
