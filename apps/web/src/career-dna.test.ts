import { describe, expect, it } from "vitest";
import {
  CareerDnaBody,
  type CareerDnaView,
  changeSummary,
  dimensionRow,
  emptyReport,
  NO_REPORT,
  NOT_BUILT_YET,
  showDirections,
  sinceLine,
  versionLine,
} from "./career-dna";

// The Career DNA page's words (NS-130 slice 8). Invented reports only.

type Report = NonNullable<CareerDnaView["report"]>;

const REPORT: Report = {
  version: 3,
  createdAt: "2026-11-27T04:30:00.000Z",
  label: "Builder",
  dimensions: [
    { key: "engineering", label: "Engineering", band: "high", points: 12, evidenceCount: 11 },
    { key: "leadership", label: "Leadership", band: "not_enough", points: null, evidenceCount: 1 },
  ],
  first: false,
  changes: ["Engineering moved up from Medium to High."],
  previous: {
    createdAt: "2026-11-20T09:00:00.000Z",
    dimensions: [{ key: "engineering", band: "medium" }],
  },
};

describe("dimensionRow", () => {
  it("puts a scored dimension's band and evidence in words", () => {
    expect(dimensionRow(REPORT.dimensions[0] as Report["dimensions"][number])).toEqual({
      key: "engineering",
      name: "Engineering",
      band: "High",
      evidence: "backed by 11 things from your resume and stories",
    });
  });

  it("says a thin dimension has not enough evidence, with a singular count", () => {
    expect(dimensionRow(REPORT.dimensions[1] as Report["dimensions"][number])).toEqual({
      key: "leadership",
      name: "Leadership",
      band: "Not enough evidence yet",
      evidence: "backed by 1 thing from your resume and stories",
    });
  });

  it("shows a dimension the current rubric doesn't know by its key, never dropping it", () => {
    expect(
      dimensionRow({ key: "design", label: null, band: "low", points: 3, evidenceCount: 3 }).name,
    ).toBe("design");
  });
});

describe("changeSummary", () => {
  it("passes the report's own change sentences through", () => {
    expect(changeSummary(REPORT)).toEqual(["Engineering moved up from Medium to High."]);
  });

  it("keeps the report's own first-report sentence instead of writing its own", () => {
    expect(
      changeSummary({ ...REPORT, first: true, changes: ["This is your first Career DNA report."] }),
    ).toEqual(["This is your first Career DNA report."]);
  });

  it("still says something when the list is empty, for a first report and for a later one", () => {
    expect([
      changeSummary({ ...REPORT, first: true, changes: [] }),
      changeSummary({ ...REPORT, changes: [] }),
    ]).toEqual([
      ["This is your first Career DNA report."],
      ["Nothing changed since your last report."],
    ]);
  });
});

describe("versionLine", () => {
  it("gives the day it was last built, with no version number", () => {
    expect(versionLine(REPORT)).toBe("Updated Nov 27, 2026");
  });
});

describe("CareerDnaBody", () => {
  it("accepts no report yet", () => {
    expect(CareerDnaBody.parse({ report: null })).toEqual({ report: null });
  });

  it("refuses a band outside the four the report uses", () => {
    const bad = { report: { ...REPORT, dimensions: [{ ...REPORT.dimensions[0], band: "huge" }] } };
    expect(CareerDnaBody.safeParse(bad).success).toBe(false);
  });
});

describe("the Career DNA page for a first-time user (NS-302)", () => {
  it("says what Career DNA is before there is a report, and spells a dropped key in words", () => {
    expect([
      NO_REPORT,
      dimensionRow({ key: "people_skills", label: null, band: "low", points: 3, evidenceCount: 3 })
        .name,
    ]).toEqual([
      "Career DNA shows what your experience is strongest at and which kinds of roles it points to. It appears once you add your resume.",
      "people skills",
    ]);
  });
});

describe("the empty Career DNA page (NS-302)", () => {
  it("offers to add a resume when there is none, and to add it again when its report wasn't built", () => {
    expect([emptyReport("no_resume"), emptyReport("ok"), emptyReport("unreadable")]).toEqual([
      { text: NO_REPORT, link: { href: "/settings/resume", text: "Add your resume" } },
      { text: NOT_BUILT_YET, link: { href: "/settings/resume", text: "Add your resume again" } },
      { text: NO_REPORT, link: null },
    ]);
  });
  it("hides the other cards only when there is no report because there is no resume", () => {
    expect([
      showDirections(true, false, "no_resume"),
      showDirections(true, false, "ok"),
      showDirections(true, false, "unreadable"),
      showDirections(true, true, "no_resume"),
      showDirections(false, true, "ok"),
    ]).toEqual([false, true, true, true, false]);
  });
  it("says a date it can't read as recently", () => {
    expect(versionLine({ ...REPORT, createdAt: "not a date" })).toBe("Updated recently");
  });
});

describe("sinceLine (slice 13)", () => {
  it("heads the changes with the day of the version they compare with", () => {
    expect(sinceLine(REPORT)).toBe("Since Nov 20, 2026:");
  });
  it("heads nothing for the first report or a date it can't read", () => {
    expect([
      sinceLine({ ...REPORT, first: true, previous: null }),
      sinceLine({ ...REPORT, previous: { createdAt: "not a date", dimensions: [] } }),
    ]).toEqual([null, null]);
  });
});
