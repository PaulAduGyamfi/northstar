import { describe, expect, it } from "vitest";
import { MIN_SAMPLE } from "./pipeline-metrics.js";
import {
  applyChain,
  type ChainInput,
  stageHours,
  type TimeToApplyRow,
  timeToApplySummary,
} from "./time-to-apply.js";

const H = 60 * 60 * 1000;
const T0 = new Date("2026-12-01T00:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * H);

// A synthetic application with all five times: posted at 0, found at 2, ready at 5, approved at
// 17 by Paul, sent at 18.
const full: ChainInput = {
  postedAt: at(0),
  detectedAt: at(2),
  moves: [
    { to: "package_ready", at: at(5) },
    { to: "submitted", at: at(18) },
  ],
  approvals: [{ at: at(17), by: "paul" }],
};

describe("applyChain", () => {
  it("reads the five times and who approved from one application", () => {
    expect(applyChain(full)).toEqual({
      postedAt: at(0),
      detectedAt: at(2),
      packageReadyAt: at(5),
      approvedAt: at(17),
      approvedBy: "paul",
      submittedAt: at(18),
    });
  });

  it("measures a round prepared again from its own ready time, not the first one", () => {
    const chain = applyChain({
      ...full,
      moves: [
        { to: "package_ready", at: at(5) },
        { to: "package_ready", at: at(10) },
        { to: "submitted", at: at(18) },
      ],
    });
    expect(chain.packageReadyAt).toEqual(at(10));
  });

  it("takes the newest ready time when nothing was approved yet", () => {
    const chain = applyChain({
      ...full,
      moves: [
        { to: "package_ready", at: at(5) },
        { to: "package_ready", at: at(10) },
      ],
      approvals: [],
    });
    expect([chain.packageReadyAt, chain.approvedAt, chain.approvedBy]).toEqual([
      at(10),
      null,
      null,
    ]);
  });

  it("takes the first approval and the first send", () => {
    const chain = applyChain({
      ...full,
      moves: [
        { to: "package_ready", at: at(5) },
        { to: "submitted", at: at(18) },
        { to: "submitted", at: at(30) },
      ],
      approvals: [
        { at: at(6), by: "rule" },
        { at: at(17), by: "paul" },
      ],
    });
    expect([chain.approvedAt, chain.approvedBy, chain.submittedAt]).toEqual([
      at(6),
      "rule",
      at(18),
    ]);
  });
});

describe("stageHours", () => {
  it("gives each stage's hours, with the approval delay its own stage", () => {
    expect(stageHours(applyChain(full))).toEqual({
      hours: { detect: 2, prepare: 3, approval: 12, send: 1, total: 18 },
      outOfOrder: [],
    });
  });

  it("leaves a stage null when either end is unknown", () => {
    const chain = applyChain({ ...full, postedAt: null, approvals: [] });
    expect(stageHours(chain).hours).toEqual({
      detect: null,
      prepare: 3,
      approval: null,
      send: null,
      total: null,
    });
  });

  it("leaves out a stage whose end comes before its start and names it", () => {
    // A board's posting date after the time Northstar found the job: two clocks disagree.
    const chain = applyChain({ ...full, postedAt: at(3) });
    expect(stageHours(chain)).toEqual({
      hours: { detect: null, prepare: 3, approval: 12, send: 1, total: 15 },
      outOfOrder: ["detect"],
    });
  });
});

const row = (chain: ChainInput, waiting = false): TimeToApplyRow => ({ ...chain, waiting });

// n applications whose approval took 1, 2, … n hours, approved by `by`.
function many(n: number, by: "paul" | "rule"): TimeToApplyRow[] {
  return Array.from({ length: n }, (_, i) =>
    row({
      postedAt: at(0),
      detectedAt: at(1),
      moves: [
        { to: "package_ready", at: at(2) },
        { to: "submitted", at: at(4 + i) },
      ],
      approvals: [{ at: at(3 + i), by }],
    }),
  );
}

describe("timeToApplySummary", () => {
  it("gives no times below the minimum sample, only the count", () => {
    const summary = timeToApplySummary(many(MIN_SAMPLE - 1, "paul"), at(100));
    expect(summary.approval.all).toEqual({
      n: MIN_SAMPLE - 1,
      enough: false,
      p50Hours: null,
      p90Hours: null,
    });
  });

  it("gives the nearest-rank median and 90th percentile at the minimum sample", () => {
    const summary = timeToApplySummary(many(MIN_SAMPLE, "paul"), at(100));
    // Approval delays are 1…20 hours: the 10th and the 18th.
    expect(summary.approval.all).toEqual({ n: 20, enough: true, p50Hours: 10, p90Hours: 18 });
  });

  it("splits the approval delay by who approved, apart from the other stages", () => {
    const summary = timeToApplySummary([...many(MIN_SAMPLE, "paul"), ...many(3, "rule")], at(100));
    expect([
      summary.approval.byApprover.paul.n,
      summary.approval.byApprover.rule.n,
      summary.approval.all.n,
      summary.stages.map((s) => s.stage),
    ]).toEqual([20, 3, 23, ["detect", "prepare", "send", "total"]]);
  });

  it("counts the packages waiting for approval and how long the oldest has waited", () => {
    const waitingRow = (readyAt: number) =>
      row(
        {
          postedAt: at(0),
          detectedAt: at(1),
          moves: [{ to: "package_ready", at: at(readyAt) }],
          approvals: [],
        },
        true,
      );
    const summary = timeToApplySummary([waitingRow(40), waitingRow(10)], at(50));
    expect(summary.approval.waiting).toEqual({ count: 2, oldestHours: 40 });
  });

  it("counts a new round after an earlier approval from its own ready time", () => {
    const reround = row(
      {
        postedAt: at(0),
        detectedAt: at(1),
        moves: [
          { to: "package_ready", at: at(2) },
          { to: "package_ready", at: at(30) },
        ],
        approvals: [{ at: at(3), by: "paul" }],
      },
      true,
    );
    expect(timeToApplySummary([reround], at(50)).approval.waiting).toEqual({
      count: 1,
      oldestHours: 20,
    });
  });

  it("says nothing is waiting when no package waits", () => {
    expect(timeToApplySummary(many(2, "paul"), at(100)).approval.waiting).toEqual({
      count: 0,
      oldestHours: null,
    });
  });

  it("counts the applications with a stage out of order instead of showing it", () => {
    const summary = timeToApplySummary([row({ ...full, postedAt: at(3) }), row(full)], at(100));
    expect([summary.skipped, summary.stages.find((s) => s.stage === "detect")?.stat.n]).toEqual([
      1, 1,
    ]);
  });
});
