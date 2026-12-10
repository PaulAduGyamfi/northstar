import { describe, expect, it } from "vitest";
import {
  addTrackWords,
  type CareerDirectionView,
  DirectionsBody,
  directionRow,
  gapLine,
  trackFromGap,
} from "./career-directions";

// The words for directions and evidence gaps on the Career DNA page (NS-130 slice 9). Invented
// roles and requirements only.

const DIRECTION: CareerDirectionView = {
  rank: 1,
  role: "backend engineer",
  jobCount: 4,
  coverage: 62,
  matchedAtoms: 3,
  gaps: [
    { requirement: "Kafka", jobs: 3 },
    { requirement: "Rust", jobs: 1 },
  ],
  freshJobs: 2,
};

describe("directionRow", () => {
  it("says a direction's coverage, evidence, fresh jobs and gaps in words", () => {
    expect(directionRow(DIRECTION)).toEqual({
      key: "1",
      role: "backend engineer",
      coverage: "Your work covers 62% of what 4 jobs ask for",
      evidence: "Backed by 3 lines of your work",
      fresh: "2 jobs posted in the last 7 days",
      gaps: ["Kafka (3 jobs)", "Rust (1 job)"],
    });
  });

  it("uses singular counts and says when nothing is fresh or no must-haves are listed", () => {
    const row = directionRow({ ...DIRECTION, coverage: null, matchedAtoms: 1, freshJobs: 0 });
    expect([row.coverage, row.evidence, row.fresh]).toEqual([
      "4 jobs; they list no must-haves",
      "Backed by 1 line of your work",
      "None posted in the last 7 days",
    ]);
  });
});

describe("gapLine", () => {
  it("suggests proof for a thin or low dimension, with its evidence count", () => {
    expect([
      gapLine({
        rank: 1,
        kind: "dimension",
        label: "Leadership",
        band: "not_enough",
        evidenceCount: 1,
      }),
      gapLine({
        rank: 2,
        kind: "dimension",
        label: "Communication",
        band: "low",
        evidenceCount: 4,
      }),
    ]).toEqual([
      {
        key: "1",
        what: "Build proof for Leadership",
        why: "only 1 thing from your resume and stories shows it so far",
      },
      {
        key: "2",
        what: "Build proof for Communication",
        why: "4 things from your resume and stories show it, a low count",
      },
    ]);
  });

  it("suggests proof for a requirement, with the share of jobs that ask for it", () => {
    expect(
      gapLine({
        rank: 3,
        kind: "requirement",
        requirement: "Kafka",
        role: "backend engineer",
        jobs: 3,
        share: 75,
      }),
    ).toEqual({
      key: "3",
      what: "Build proof for Kafka",
      why: "75% of backend engineer jobs ask for it (3 jobs)",
    });
  });
});

describe("trackFromGap", () => {
  it("names the track with the row's own words: a project for a strength, a skill for a job's ask", () => {
    expect([
      trackFromGap({
        rank: 1,
        kind: "dimension",
        label: "Leadership",
        band: "low",
        evidenceCount: 4,
      }),
      trackFromGap({
        rank: 2,
        kind: "requirement",
        requirement: "Kafka",
        role: "backend engineer",
        jobs: 3,
        share: 75,
      }),
    ]).toEqual([
      { name: "Build proof for Leadership", type: "project" },
      { name: "Build proof for Kafka", type: "skill" },
    ]);
  });

  it("offers no track for a name over 120 characters, never a cut one", () => {
    const gap = (requirement: string) => ({
      rank: 1,
      kind: "requirement" as const,
      requirement,
      role: "backend engineer",
      jobs: 2,
      share: 50,
    });
    // "Build proof for " is 16 characters, so 104 more is exactly 120.
    expect(trackFromGap(gap("k".repeat(104)))?.name).toHaveLength(120);
    expect(trackFromGap(gap("k".repeat(105)))).toBeNull();
  });
});

describe("addTrackWords", () => {
  it("words every answer, linking to the tracks page except when nothing could be saved", () => {
    expect(
      ["added", "already", "too_many", "invalid_track", "unavailable", null].map(addTrackWords),
    ).toEqual([
      { text: "Added to your growth tracks as one to start later.", toTracks: true },
      { text: "This is already one of your growth tracks.", toTracks: true },
      {
        text: "You have 50 growth tracks, the most there can be. Remove one first.",
        toTracks: true,
      },
      { text: "Northstar couldn't save this as a track. Add it by hand instead.", toTracks: true },
      {
        text: "Northstar couldn't save this right now. Nothing is lost. Try again soon.",
        toTracks: false,
      },
      {
        text: "Northstar couldn't save this right now. Nothing is lost. Try again soon.",
        toTracks: false,
      },
    ]);
  });
});

describe("DirectionsBody", () => {
  it("accepts no directions before a resume import and refuses an unknown gap kind", () => {
    expect([
      DirectionsBody.safeParse({ directions: null }).success,
      DirectionsBody.safeParse({
        directions: { hasReport: true, list: [], gaps: [{ kind: "other" }] },
      }).success,
    ]).toEqual([true, false]);
  });
});
