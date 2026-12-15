import { describe, expect, it } from "vitest";
import { jobBars } from "./dna-requirements";
import type { JobView } from "./jobs";

function job(rank: number, matched: number, total: number): JobView {
  return {
    id: `job-${rank}`,
    rank,
    title: "Engineer",
    company: "Example Corp",
    location: null,
    remote: null,
    ageHours: 1,
    fit: null,
    url: null,
    why: {
      title: "match",
      levelMismatch: false,
      pay: "unknown",
      place: "unknown",
      mustHave: { matched, total },
      missing: [],
      dealbreaker: false,
    },
  };
}

describe("jobBars", () => {
  it("keeps fit separate from required-skill coverage and omits the scoring reason", () => {
    const fit = { score: 76, band: "suggest" as const, reason: "test", stretch: false };
    const bars = jobBars([job(1, 0, 0), { ...job(2, 2, 2), fit }]);
    expect(bars[0]?.fit).toEqual({ score: 76, band: "suggest" });
  });
  it("pairs counts from each job in input order, including no matches and full matches", () => {
    const bars = jobBars([job(4, 2, 5), job(1, 0, 2), job(3, 1, 1)]);
    expect(bars).toEqual([
      { id: "job-4", rank: 4, title: "Engineer", company: "Example Corp", matched: 2, missing: 3 },
      { id: "job-1", rank: 1, title: "Engineer", company: "Example Corp", matched: 0, missing: 2 },
      { id: "job-3", rank: 3, title: "Engineer", company: "Example Corp", matched: 1, missing: 0 },
    ]);
  });

  it("returns no bars for empty data or jobs without listed requirements", () => {
    expect(jobBars([])).toEqual([]);
    expect(
      jobBars([job(1, 0, 0), { ...job(2, 1, 2), why: null }, { ...job(3, 1, 2), why: undefined }]),
    ).toEqual([]);
  });

  it.each([
    [-1, 2],
    [3, 2],
    [0, -1],
    [0.5, 1],
    [1, 1.5],
    [Number.NaN, 2],
    [1, Number.POSITIVE_INFINITY],
    [1, Number.MAX_SAFE_INTEGER + 1],
  ])(
    "skips invalid counts (%s matched out of %s) without dropping other jobs",
    (matched, total) => {
      const bars = jobBars([job(1, matched, total), job(2, 1, 2)]);
      expect(bars.map((bar) => bar.rank)).toEqual([2]);
    },
  );
});
