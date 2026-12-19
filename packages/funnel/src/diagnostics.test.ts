import { describe, expect, it } from "vitest";
import { buildDiagnostics, readBaselines } from "./diagnostics.js";
import { judgeHypotheses, summarize } from "./hypotheses.js";
import type { FunnelRecord } from "./records.js";
import { type Baselines, buildReport } from "./report.js";

const NOW = new Date("2026-11-01T00:00:00Z");
const BASELINES: Baselines = {
  note: "test",
  steps: {
    "applied>responded": { rate: 0.1, source: "assumption" },
    "responded>screen": { rate: 0.6, source: "assumption" },
    "screen>technical": { rate: 0.5, source: "assumption" },
    "technical>onsite": { rate: 0.4, source: "assumption" },
    "onsite>offer": { rate: 0.3, source: "assumption" },
  },
};

// Synthetic records only. `hours` is the time to rejection.
function recs(n: number, over: Partial<FunnelRecord> & { hours?: number } = {}): FunnelRecord[] {
  const { hours = 72, ...rest } = over;
  return Array.from({ length: n }, (_, i) => {
    const appliedAt = new Date(Date.UTC(2026, 2, 1 + (i % 28)));
    return {
      company: `Company ${i}`,
      role: "Engineer",
      appliedAt,
      stage: "applied",
      outcome: "rejected",
      outcomeAt: new Date(appliedAt.getTime() + hours * 3_600_000),
      channel: null,
      source: "gmail",
      ...rest,
    };
  });
}
const diag = (records: FunnelRecord[], facts: { mismatches: number } | null = null) =>
  buildDiagnostics(records, BASELINES, facts, NOW);

describe("buildDiagnostics", () => {
  it("with no records gives zero counts, every step too thin to rate and no diagnosis", () => {
    const d = diag([]);
    expect(d.total).toBe(0);
    expect(d.stages).toEqual({
      applied: 0,
      responded: 0,
      screen: 0,
      technical: 0,
      onsite: 0,
      offer: 0,
    });
    expect(d.steps.map((s) => [s.key, s.status, s.rate])).toEqual([
      ["applied>responded", "insufficient", null],
      ["responded>screen", "insufficient", null],
      ["screen>technical", "insufficient", null],
      ["technical>onsite", "insufficient", null],
      ["onsite>offer", "insufficient", null],
    ]);
    expect(d.diagnosis).toEqual({ kind: "none" });
    expect(d.minSample).toBe(20);
    expect(d.tooNewDays).toBe(14);
  });

  it("lists every channel in a fixed order, with zeros for one that has no applications", () => {
    const d = diag([
      ...recs(3, { channel: "referral", stage: "responded" }),
      ...recs(2, { channel: "cold" }),
    ]);
    expect(d.channels).toEqual([
      { channel: "cold", applications: 2, responded: 0 },
      { channel: "referral", applications: 3, responded: 3 },
      { channel: "outreach", applications: 0, responded: 0 },
      { channel: "recruiter_inbound", applications: 0, responded: 0 },
    ]);
  });

  it("calls knockout filters out at exactly 30% fast rejections of 20 timed", () => {
    expect(diag([...recs(6, { hours: 5 }), ...recs(14, { hours: 72 })]).knockout).toBe(true);
  });

  it("doesn't call knockout filters out just below 30%", () => {
    expect(diag([...recs(5, { hours: 5 }), ...recs(15, { hours: 72 })]).knockout).toBe(false);
  });

  it("doesn't call knockout filters out with fewer than 20 timed rejections", () => {
    const d = diag([...recs(10, { hours: 5 }), ...recs(9, { hours: 72 })]);
    expect(d.fastShare).toBeCloseTo(10 / 19, 10);
    expect(d.knockout).toBe(false);
  });

  it("gives each hypothesis its basis as counts, matching the CLI's evidence", () => {
    const records = [...recs(6, { hours: 5 }), ...recs(14, { hours: 72 })];
    const d = diag(records, { mismatches: 2 });
    const byId = Object.fromEntries(d.hypotheses.map((h) => [h.id, h]));
    expect(byId.H2).toEqual({
      id: "H2",
      status: "supported",
      basis: { kind: "fast_rejections", fast: 6, timed: 20 },
    });
    expect(byId.H11).toEqual({
      id: "H11",
      status: "supported",
      basis: { kind: "facts", mismatches: 2 },
    });
    expect(byId.H1?.basis).toEqual({ kind: "needs", data: "posting_dates" });
    expect(byId.H6?.basis).toEqual({ kind: "cold", cold: 0, known: 0 });
    expect(byId.H4?.basis).toEqual({
      kind: "steps",
      steps: ["responded>screen"],
      verdict: "unclear",
    });
  });

  it("names the facts check first, as the CLI's summary does", () => {
    const records = [...recs(6, { hours: 5 }), ...recs(14, { hours: 72 })];
    const d = diag(records, { mismatches: 1 });
    expect(d.diagnosis).toEqual({ kind: "hypothesis", id: "H11" });
    const report = buildReport(records, BASELINES, NOW);
    expect(summarize(judgeHypotheses(report, records, { mismatches: 1 }), report)).toContain(
      "(H11)",
    );
  });

  it("names the leakiest step when no hypothesis is supported", () => {
    // 40 applied, none answered: applied → responded is far below its 10% baseline.
    const d = diag(recs(40, { outcome: "ghosted", outcomeAt: null }), { mismatches: 0 });
    expect(d.leakiest).toBe("applied>responded");
    expect(d.diagnosis).toEqual({ kind: "step", step: "applied>responded" });
  });

  it("carries no company or role", () => {
    const text = JSON.stringify(diag(recs(25, { company: "Initrode", role: "Welder" })));
    expect(text).not.toContain("Initrode");
    expect(text).not.toContain("Welder");
  });
});

describe("readBaselines", () => {
  it("reads the committed assumed rates", async () => {
    const b = await readBaselines();
    expect(b.steps["applied>responded"].rate).toBe(0.1);
  });
});

// Every hypothesis's basis next to the CLI's evidence string, so the two can't drift apart.
describe("each hypothesis's basis matches its evidence", () => {
  const judge = (records: FunnelRecord[], facts: { mismatches: number } | null) =>
    judgeHypotheses(buildReport(records, BASELINES, NOW), records, facts).map((h) => [
      h.id,
      h.status,
      h.evidence,
      h.basis,
    ]);

  it("with no records and no facts check", () => {
    expect(judge([], null)).toEqual([
      [
        "H1",
        "untested",
        "needs posting dates, which arrive with ATS polling (NS-115)",
        { kind: "needs", data: "posting_dates" },
      ],
      [
        "H2",
        "untested",
        "0 timed rejections; needs 20",
        { kind: "fast_rejections", fast: 0, timed: 0 },
      ],
      [
        "H3",
        "untested",
        "needs fit scores per application, which arrive with fit scoring (NS-116)",
        { kind: "needs", data: "fit_scores" },
      ],
      [
        "H4",
        "untested",
        "responded → screen: not enough data or not the leakiest step",
        { kind: "steps", steps: ["responded>screen"], verdict: "unclear" },
      ],
      [
        "H5",
        "untested",
        "needs a gap-narrative variant test (DX-006)",
        { kind: "needs", data: "gap_test" },
      ],
      [
        "H6",
        "untested",
        "0 applications with a known channel; needs 20 (add a channel column to your tracker)",
        { kind: "cold", cold: 0, known: 0 },
      ],
      [
        "H8",
        "untested",
        "screen → technical, technical → onsite: not enough data or not the leakiest step",
        { kind: "steps", steps: ["screen>technical", "technical>onsite"], verdict: "unclear" },
      ],
      [
        "H9",
        "untested",
        "a market-wide question your own funnel can't settle",
        { kind: "needs", data: "market" },
      ],
      [
        "H10",
        "untested",
        "0 timed rejections; needs 20",
        { kind: "fast_rejections", fast: 0, timed: 0 },
      ],
      [
        "H11",
        "untested",
        "the employment-facts check has never run",
        { kind: "facts", mismatches: null },
      ],
    ]);
  });

  it("weakened fast rejections and channel, a clean facts check", () => {
    const records = [
      ...recs(5, { hours: 5, channel: "referral" }),
      ...recs(15, { hours: 72, channel: "cold" }),
    ];
    const byId = Object.fromEntries(judge(records, { mismatches: 0 }).map((r) => [r[0], r]));
    expect([byId.H2, byId.H6, byId.H11]).toEqual([
      [
        "H2",
        "weakened",
        "5 of 20 rejections (25%) came within 24 h",
        { kind: "fast_rejections", fast: 5, timed: 20 },
      ],
      [
        "H6",
        "weakened",
        "15 of 20 (75%) were cold applications",
        { kind: "cold", cold: 15, known: 20 },
      ],
      [
        "H11",
        "weakened",
        "the last facts check found no mismatch",
        { kind: "facts", mismatches: 0 },
      ],
    ]);
  });

  it("a supported channel and a leakiest step", () => {
    // 40 cold applications, none answered: applied → responded leaks, but no hypothesis covers it.
    const records = recs(40, { channel: "cold", outcome: "ghosted", outcomeAt: null });
    const byId = Object.fromEntries(judge(records, null).map((r) => [r[0], r]));
    expect(byId.H6).toEqual([
      "H6",
      "supported",
      "40 of 40 (100%) were cold applications",
      { kind: "cold", cold: 40, known: 40 },
    ]);
  });

  it("a leakiest and an at-baseline step", () => {
    // 40 answered, 30 screened, 4 to technical: screen → technical (4 of 30) leaks; responded →
    // screen (30 of 40) is at its baseline.
    const records = [
      ...recs(10, { stage: "responded" }),
      ...recs(26, { stage: "screen" }),
      ...recs(4, { stage: "technical" }),
    ];
    const byId = Object.fromEntries(judge(records, null).map((r) => [r[0], r]));
    expect([byId.H4?.[1], byId.H4?.[3], byId.H8?.[1], byId.H8?.[3]]).toEqual([
      "weakened",
      { kind: "steps", steps: ["responded>screen"], verdict: "at_baseline" },
      "supported",
      { kind: "steps", steps: ["screen>technical", "technical>onsite"], verdict: "leakiest" },
    ]);
  });
});

describe("the outreach channel (NS-538 slice 4c-2)", () => {
  it("counts outreach in the channel table only, never in the cold-apply check", () => {
    const records = [...recs(20, { channel: "cold" }), ...recs(25)];
    const tagged = records.map((r, i) => (i >= 20 ? { ...r, channel: "outreach" as const } : r));
    const plain = buildDiagnostics(records, BASELINES, null, NOW);
    const withOutreach = buildDiagnostics(records, BASELINES, null, NOW, tagged);
    const cold = (d: typeof plain) => d.hypotheses.find((h) => h.basis.kind === "cold");
    expect([
      withOutreach.channels.find((c) => c.channel === "outreach")?.applications,
      plain.channels.find((c) => c.channel === "outreach")?.applications,
      cold(withOutreach),
    ]).toEqual([25, 0, cold(plain)]);
  });
});
