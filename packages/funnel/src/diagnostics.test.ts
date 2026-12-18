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
