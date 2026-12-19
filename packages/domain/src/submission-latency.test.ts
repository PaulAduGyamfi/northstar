import { describe, expect, it } from "vitest";
import { APPLY_ATS } from "./apply-package.js";
import { MIN_SAMPLE } from "./pipeline-metrics.js";
import {
  type LatencyRow,
  latencySummary,
  nearestRank,
  TIERS,
  tierOf,
} from "./submission-latency.js";

const T0 = new Date("2026-12-01T10:00:00Z");
const row = (seconds: number, over: Partial<LatencyRow> = {}): LatencyRow => ({
  ats: "greenhouse",
  status: "submitted",
  reason: null,
  startedAt: T0,
  finishedAt: new Date(T0.getTime() + seconds * 1000),
  ...over,
});
const rows = (n: number, over: Partial<LatencyRow> = {}): LatencyRow[] =>
  Array.from({ length: n }, (_, i) => row(i + 1, over));
const tier = (s: ReturnType<typeof latencySummary>, t: string) => s.tiers.find((x) => x.tier === t);

describe("tierOf", () => {
  it("puts every recorded site in the compiled tier and the general filler in fallback", () => {
    for (const ats of APPLY_ATS) expect(tierOf(ats)).toBe("compiled");
    expect(tierOf("generic")).toBe("fallback");
  });

  it("gives an unknown code no tier rather than a guessed one", () => {
    expect(tierOf("workday")).toBeNull();
    expect(tierOf("toString")).toBeNull();
    expect(tierOf("")).toBeNull();
  });
});

describe("nearestRank", () => {
  it("picks the smallest value with at least that share at or below it", () => {
    const sorted = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(nearestRank(sorted, 0.5)).toBe(10);
    expect(nearestRank(sorted, 0.9)).toBe(18);
    expect(nearestRank([7], 0.9)).toBe(7);
    expect(nearestRank([], 0.5)).toBeNull();
  });
});

describe("latencySummary", () => {
  it("always lists every tier and marks the API tier as having no path", () => {
    const s = latencySummary([]);
    expect(s.tiers.map((t) => t.tier)).toEqual([...TIERS]);
    expect(tier(s, "api")).toMatchObject({ noPath: true, outcomes: { submitted: { n: 0 } } });
    expect(tier(s, "compiled")?.noPath).toBe(false);
    expect(tier(s, "fallback")?.noPath).toBe(false);
  });

  it("gives counts only below the minimum sample and percentiles from it", () => {
    const few = latencySummary(rows(MIN_SAMPLE - 1));
    expect(tier(few, "compiled")?.outcomes.submitted).toEqual({
      n: MIN_SAMPLE - 1,
      enough: false,
      p50Seconds: null,
      p90Seconds: null,
    });
    const enough = latencySummary(rows(MIN_SAMPLE));
    expect(tier(enough, "compiled")?.outcomes.submitted).toEqual({
      n: 20,
      enough: true,
      p50Seconds: 10,
      p90Seconds: 18,
    });
  });

  it("sorts the times before it picks, and picks a real send's time", () => {
    // 10, 20, … 200 seconds, out of order: the median is 100 and nine in ten is 180.
    const order = [7, 19, 2, 13, 5, 20, 1, 16, 10, 4, 18, 8, 14, 3, 11, 17, 6, 12, 15, 9];
    const s = latencySummary(order.map((k) => row(k * 10)));
    expect(tier(s, "compiled")?.outcomes.submitted).toEqual({
      n: 20,
      enough: true,
      p50Seconds: 100,
      p90Seconds: 180,
    });
  });

  it("splits submitted runs from runs that stopped for Paul", () => {
    const s = latencySummary([
      ...rows(20),
      ...rows(3, { status: "needs_human", reason: "captcha" }),
    ]);
    expect(tier(s, "compiled")?.outcomes.submitted.n).toBe(20);
    expect(tier(s, "compiled")?.outcomes.stopped.n).toBe(3);
  });

  it("leaves out runs still going, crashed runs, runs that never reached the browser and unknown sites", () => {
    const s = latencySummary([
      row(5, { status: "in_progress", finishedAt: null }),
      row(900, { status: "needs_human", reason: "outcome_unknown" }),
      row(0, { status: "needs_human", reason: "status_conflict" }),
      row(5, { ats: "workday" }),
      row(5, { status: "something_else" }),
    ]);
    for (const t of s.tiers) {
      expect(t.outcomes.submitted.n + t.outcomes.stopped.n).toBe(0);
    }
    expect(s.sites).toEqual([]);
    expect(s.skipped).toBe(0);
  });

  it("counts a run that finished before it started as skipped, never as a time", () => {
    const s = latencySummary([row(-3), row(4)]);
    expect(s.skipped).toBe(1);
    expect(tier(s, "compiled")?.outcomes.submitted.n).toBe(1);
  });

  it("groups each site under its own tier, sorted by code", () => {
    const s = latencySummary([row(1, { ats: "lever" }), row(2, { ats: "generic" }), row(3)]);
    expect(s.sites.map((x) => [x.ats, x.tier, x.outcomes.submitted.n])).toEqual([
      ["generic", "fallback", 1],
      ["greenhouse", "compiled", 1],
      ["lever", "compiled", 1],
    ]);
    expect(tier(s, "compiled")?.outcomes.submitted.n).toBe(2);
    expect(tier(s, "fallback")?.outcomes.submitted.n).toBe(1);
  });
});
