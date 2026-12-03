import { describe, expect, it } from "vitest";
import { BAND_RING, chartSummary, LABEL_SIZE, radar, rowId, VIEW } from "./career-dna-chart";

// The Career DNA chart's geometry (NS-130 slice 13). Invented dimensions only.

const SIX = [
  { key: "engineering", band: "high" as const },
  { key: "architecture", band: "medium" as const },
  { key: "infrastructure", band: "low" as const },
  { key: "leadership", band: "not_enough" as const },
  { key: "communication", band: "medium" as const },
  { key: "problem_solving", band: "high" as const },
];
const CENTRE = `${VIEW.width / 2},${VIEW.height / 2}`;

describe("radar", () => {
  it("puts each point on its band's ring, starting straight up and going clockwise", () => {
    const chart = radar(SIX, null);
    // Engineering is high, so straight up at the full radius; leadership has too little, the centre.
    expect([
      chart?.points[0]?.x,
      chart?.points[0]?.y,
      chart?.points[3]?.x,
      chart?.points[3]?.y,
    ]).toEqual([210, 38, 210, 94]);
  });

  it("puts a dimension with not enough evidence at the centre", () => {
    expect(BAND_RING.not_enough).toBe(0);
    const chart = radar(SIX, null);
    expect(chart?.shape.split(" ")[3]).toBe(CENTRE);
  });

  it("draws three rings and one spoke per dimension, a hexagon for six", () => {
    const chart = radar(SIX, null);
    expect([chart?.rings.length, chart?.spokes.length, chart?.rings[2]?.split(" ").length]).toEqual(
      [3, 6, 6],
    );
  });

  it("draws the last report as an outline on the same spokes, its missing dimensions at the centre", () => {
    const chart = radar(SIX, [
      { key: "engineering", band: "medium" },
      { key: "retired", band: "high" },
    ]);
    const outline = chart?.outline?.split(" ") ?? [];
    // Engineering was medium: two thirds of the way up. Architecture wasn't there: the centre.
    expect([outline.length, outline[0], outline[1]]).toEqual([6, "210,56.67", CENTRE]);
  });

  it("draws no outline without a last report", () => {
    expect(radar(SIX, null)?.outline).toBe(null);
  });

  it("handles a count other than six, and makes no shape from fewer than three", () => {
    expect([radar(SIX.slice(0, 4), null)?.points.length, radar(SIX.slice(0, 2), null)]).toEqual([
      4,
      null,
    ]);
  });

  it("anchors top and bottom labels in the middle and side labels away from the chart", () => {
    expect(radar(SIX, null)?.points.map((p) => p.anchor)).toEqual([
      "middle",
      "start",
      "start",
      "middle",
      "end",
      "end",
    ]);
  });

  // The longest rubric name, at a generous width per letter, beside or centred on its spoke.
  it("keeps every label, even the longest name, inside the drawing", () => {
    const width = "Problem-solving".length * LABEL_SIZE * 0.55;
    for (const p of radar(SIX, null)?.points ?? []) {
      const left =
        p.anchor === "start"
          ? p.labelX
          : p.anchor === "end"
            ? p.labelX - width
            : p.labelX - width / 2;
      expect([
        left >= 0,
        left + width <= VIEW.width,
        p.labelY - LABEL_SIZE >= 0,
        p.labelY <= VIEW.height,
      ]).toEqual([true, true, true, true]);
    }
  });
});

describe("rowId and chartSummary", () => {
  it("links a point to its table row by an id made only of safe characters", () => {
    expect([rowId("problem_solving"), rowId("odd key!")]).toEqual([
      "dna-problem_solving",
      "dna-odd-key-",
    ]);
  });
  it("describes the chart in one sentence and mentions the outline only when there is one", () => {
    expect([chartSummary(6, false), chartSummary(6, true)]).toEqual([
      "A chart of your 6 strengths. The table below gives each one in words.",
      "A chart of your 6 strengths. The table below gives each one in words. A faint outline shows your last report.",
    ]);
  });
});
