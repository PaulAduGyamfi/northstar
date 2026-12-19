import { describe, expect, it } from "vitest";
import {
  CHART,
  changeLine,
  chartPoints,
  historyNote,
  linePath,
  pointWords,
  yOf,
} from "./grade-history";

const point = (at: string, score: number, letter: "A" | "C" | "F" = "C") => ({ at, score, letter });

describe("the grade history chart", () => {
  it("places the score on a fixed 0–100 axis inside the plot", () => {
    expect([yOf(100), yOf(0)]).toEqual([CHART.top, CHART.height - CHART.bottom]);
  });

  it("places each check by its time, a longer gap a longer step", () => {
    const points = chartPoints([
      point("2026-12-01T00:00:00Z", 40, "F"),
      point("2026-12-02T00:00:00Z", 60),
      point("2026-12-11T00:00:00Z", 72),
    ]);
    const left = CHART.left;
    const right = CHART.width - CHART.right;
    expect([points[0]?.x, points[2]?.x]).toEqual([left, right]);
    expect(points[1]?.x).toBeCloseTo(left + (right - left) / 10);
    expect(points.map((p) => p.day)).toEqual(["Dec 1, 2026", "Dec 2, 2026", "Dec 11, 2026"]);
  });

  it("puts checks made at one time in the middle", () => {
    const points = chartPoints([
      point("2026-12-01T00:00:00Z", 40),
      point("2026-12-01T00:00:00Z", 50),
    ]);
    expect(points.map((p) => p.x)).toEqual([
      CHART.left + (CHART.width - CHART.left - CHART.right) / 2,
      CHART.left + (CHART.width - CHART.left - CHART.right) / 2,
    ]);
  });

  it("draws one line through the points", () => {
    expect(
      linePath(chartPoints([point("2026-12-01T00:00:00Z", 0), point("2026-12-02T00:00:00Z", 100)])),
    ).toBe(
      `M${CHART.left.toFixed(1)},${yOf(0).toFixed(1)} L${(CHART.width - CHART.right).toFixed(1)},${yOf(100).toFixed(1)}`,
    );
  });
});

describe("the grade history's words", () => {
  it("says each point's day and grade, never a raw date", () => {
    expect([
      pointWords(point("2026-12-18T10:00:00Z", 72)),
      pointWords(point("2026-12-18T10:00:00Z", 91, "A")),
    ]).toEqual(["Dec 18, 2026: 72 out of 100, a C", "Dec 18, 2026: 91 out of 100, an A"]);
  });

  it("asks for another check before there is a line to draw", () => {
    expect([
      historyNote([]),
      historyNote([point("2026-12-01T00:00:00Z", 40)]),
      historyNote([point("2026-12-01T00:00:00Z", 40), point("2026-12-02T00:00:00Z", 41)]),
    ]).toEqual([
      "Your grade's history starts with your next check.",
      "Check again later to see how your grade changes.",
      null,
    ]);
  });

  it("says how far the grade moved since the first check", () => {
    const from = point("2026-12-01T00:00:00Z", 40, "F");
    expect([
      changeLine([from, point("2026-12-05T00:00:00Z", 52)]),
      changeLine([from, point("2026-12-05T00:00:00Z", 39, "F")]),
      changeLine([from, point("2026-12-05T00:00:00Z", 40, "F")]),
      changeLine([from]),
    ]).toEqual([
      "Your grade is 12 points higher than on Dec 1, 2026.",
      "Your grade is 1 point lower than on Dec 1, 2026.",
      "Your grade is the same as on Dec 1, 2026.",
      null,
    ]);
  });
});
