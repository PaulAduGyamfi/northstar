import { describe, expect, it } from "vitest";
import {
  keyWords,
  MetricsBody,
  type MetricsView,
  medianText,
  metricsEmpty,
  rateText,
  stageCount,
  stepText,
} from "./metrics";

// The metrics page's words (NS-208). Synthetic numbers only.

describe("rateText", () => {
  it("shows the rate, its count and its interval when there is enough data", () => {
    expect(rateText({ k: 8, n: 20, enough: true, rate: 0.4, low: 0.219, high: 0.613 })).toBe(
      "40% (8 of 20; 22–61%)",
    );
  });

  it("says there are too few yet below the minimum, never a percentage", () => {
    expect(rateText({ k: 3, n: 5, enough: false, rate: null, low: null, high: null })).toBe(
      "3 of 5, too few yet for a percentage",
    );
  });
});

describe("stepText (NS-312)", () => {
  it("reads a funnel step against the one before as one sentence", () => {
    expect(stepText({ k: 8, n: 20, enough: true, rate: 0.4, low: 0.219, high: 0.613 })).toBe(
      "40% of the step before (8 of 20; 22–61%)",
    );
  });

  it("says a small step is too few for a percentage, in one sentence", () => {
    expect(stepText({ k: 2, n: 5, enough: false, rate: null, low: null, high: null })).toBe(
      "2 of 5 from the step before, too few yet for a percentage",
    );
  });
});

describe("stepText with nothing before it", () => {
  it("never says 0 of 0", () => {
    expect(stepText({ k: 0, n: 0, enough: false, rate: null, low: null, high: null })).toBe(
      "None at the step before yet",
    );
  });
});

describe("keyWords for jobs with no match score (NS-312)", () => {
  it("names them as having no match score, not as not scored", () => {
    expect(keyWords("unscored")).toBe("No match score");
  });
});

describe("medianText and keyWords", () => {
  it("words a median and a group key", () => {
    expect([
      medianText({ days: 2.5, n: 12 }),
      medianText({ days: 1, n: 1 }),
      medianText({ days: null, n: 0 }),
      keyWords("under_1d"),
      keyWords("greenhouse"),
    ]).toEqual([
      "2.5 days (from 12)",
      "1 day (from 1)",
      "no data yet",
      "Applied within a day of posting",
      "Greenhouse",
    ]);
  });
});

describe("metricsEmpty (NS-301)", () => {
  const funnel = (found: number): MetricsView["funnel"] => [
    { stage: "discovered", count: found, fromPrevious: null },
  ];
  const view = (found: number): MetricsView => ({
    funnel: funnel(found),
    timeInStage: { toApply: { days: null, n: 0 }, toResponse: { days: null, n: 0 } },
    responseBy: { source: [], band: [], timeToApply: [] },
  });
  it("is empty until Northstar has found a job, and not after", () => {
    expect([metricsEmpty(view(0)), metricsEmpty(view(3))]).toEqual([true, false]);
  });
});

describe("MetricsBody", () => {
  it("refuses an answer that isn't the API's shape", () => {
    expect(MetricsBody.safeParse({ funnel: "nope" }).success).toBe(false);
  });
});

describe("stageCount (NS-425)", () => {
  it("says to connect Gmail for a mail step instead of a count of 0", () => {
    expect([
      stageCount("responded", 0, false),
      stageCount("interviewing", 0, false),
      stageCount("offer", 0, false),
      stageCount("applied", 4, false),
      stageCount("responded", 2, true),
      stageCount("responded", 3, false),
    ]).toEqual([
      "connect Gmail to see this",
      "connect Gmail to see this",
      "connect Gmail to see this",
      "4",
      "2",
      "3",
    ]);
  });
});
