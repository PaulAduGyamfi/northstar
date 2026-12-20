import { describe, expect, it } from "vitest";
import {
  PROFILE_FINDING_CODES,
  PROFILE_SCAN_SOURCES,
  type ProfileFindingCode,
  type ProfileScanSource,
} from "./profile-findings.js";
import {
  FINDING_COSTS,
  GRADE_DIMENSIONS,
  GRADE_WEIGHTS,
  type GradeScan,
  gradeLetter,
  gradeProfile,
  MAX_FIX_SUBJECTS,
} from "./profile-grade.js";

const ok = (source: ProfileScanSource, findings: GradeScan["findings"] = []): GradeScan => ({
  source,
  outcome: "ok",
  findings,
});
const allOk = PROFILE_SCAN_SOURCES.map((s) => ok(s));
const finding = (code: string, subject: string | null = null) => ({
  code,
  subject,
  profile: null,
});
const impacts = (g: ReturnType<typeof gradeProfile>) => g.fixes.reduce((s, f) => s + f.impact, 0);

describe("the grade's tables", () => {
  it("weights the five dimensions to 100", () => {
    expect(GRADE_DIMENSIONS.reduce((s, d) => s + GRADE_WEIGHTS[d], 0)).toBe(100);
  });

  it("gives every finding code a cost, and each dimension's caps add up to its weight", () => {
    const codes = Object.values(PROFILE_FINDING_CODES).flat() as ProfileFindingCode[];
    expect(Object.keys(FINDING_COSTS).sort()).toEqual([...codes].sort());
    const caps: Record<string, number> = Object.fromEntries(GRADE_DIMENSIONS.map((d) => [d, 0]));
    for (const cost of Object.values(FINDING_COSTS))
      caps[cost.dimension] = (caps[cost.dimension] ?? 0) + cost.cap;
    expect(caps).toEqual(GRADE_WEIGHTS);
  });

  it("never lets a cost per finding exceed its cap", () => {
    expect(Object.entries(FINDING_COSTS).filter(([, c]) => c.each > c.cap || c.each < 1)).toEqual(
      [],
    );
  });

  it("gives a letter for each band", () => {
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(gradeLetter)).toEqual([
      "A",
      "A",
      "B",
      "B",
      "C",
      "C",
      "D",
      "D",
      "F",
      "F",
    ]);
  });
});

describe("gradeProfile", () => {
  it("scores 100 and A when every check ran and found nothing", () => {
    const grade = gradeProfile(allOk);
    expect([grade.score, grade.letter, grade.fixes]).toEqual([100, "A", []]);
    expect(grade.dimensions.map((d) => [d.dimension, d.weight, d.points])).toEqual([
      ["discoverability", 25, 25],
      ["credibility", 25, 25],
      ["consistency", 20, 20],
      ["freshness", 10, 10],
      ["alignment", 20, 20],
    ]);
  });

  it("scores 0 with nothing checked, and one check fix per source worth all its points", () => {
    const grade = gradeProfile([]);
    expect([grade.score, grade.letter]).toEqual([0, "F"]);
    expect(grade.fixes.map((f) => [f.kind, f.source, f.impact])).toEqual([
      ["check", "github", 31],
      ["check", "consistency", 20],
      ["check", "keywords", 20],
      ["check", "site", 16],
      ["check", "linkedin", 13],
    ]);
  });

  it("counts a refused scan as unchecked and names its outcome", () => {
    const scans = allOk.map((s) =>
      s.source === "github"
        ? { source: "github" as const, outcome: "not_public", findings: [] }
        : s,
    );
    const grade = gradeProfile(scans);
    expect([grade.score, grade.fixes]).toEqual([
      69,
      [{ kind: "check", source: "github", outcome: "not_public", impact: 31 }],
    ]);
  });

  it("costs each finding in its dimension and names its subjects, ties in the codes' order", () => {
    const grade = gradeProfile(
      allOk.map((s) =>
        s.source === "github"
          ? ok("github", [
              finding("github_repo_no_description", "ledger-tools"),
              finding("github_repo_no_description", "demo-app"),
              finding("github_no_bio"),
            ])
          : s,
      ),
    );
    expect(grade.score).toBe(96);
    expect(grade.fixes).toEqual([
      {
        kind: "finding",
        source: "github",
        code: "github_no_bio",
        dimension: "discoverability",
        impact: 2,
        count: 1,
        subjects: [],
        profiles: [],
      },
      {
        kind: "finding",
        source: "github",
        code: "github_repo_no_description",
        dimension: "credibility",
        impact: 2,
        count: 2,
        subjects: ["ledger-tools", "demo-app"],
        profiles: [],
      },
    ]);
  });

  it("caps a code's cost, and lists at most ten subjects", () => {
    const stale = Array.from({ length: 12 }, (_, i) => finding("github_repo_stale", `repo-${i}`));
    const grade = gradeProfile(allOk.map((s) => (s.source === "github" ? ok("github", stale) : s)));
    const fix = grade.fixes[0];
    expect([grade.score, fix?.impact, fix?.kind === "finding" && fix.subjects.length]).toEqual([
      90,
      10,
      MAX_FIX_SUBJECTS,
    ]);
    expect(grade.dimensions.find((d) => d.dimension === "freshness")?.points).toBe(0);
  });

  it("grades an account with no public repos no higher than one whose repos need polish", () => {
    const empty = gradeProfile(
      allOk.map((s) =>
        s.source === "github"
          ? ok("github", [finding("github_no_public_repos"), finding("github_no_demo_links")])
          : s,
      ),
    );
    // Every repo-level code at its cap: five stale repos lacking a description, license and topics.
    const repos = ["a", "b", "c", "d", "e"].flatMap((r) =>
      [
        "github_repo_no_description",
        "github_repo_no_license",
        "github_repo_no_topics",
        "github_repo_stale",
      ].map((code) => finding(code, r)),
    );
    const worn = gradeProfile(
      allOk.map((s) =>
        s.source === "github" ? ok("github", [...repos, finding("github_no_demo_links")]) : s,
      ),
    );
    expect([empty.score, worn.score]).toEqual([73, 79]);
    expect(empty.fixes[0]).toMatchObject({ code: "github_no_public_repos", impact: 23 });
    expect(empty.dimensions.find((d) => d.dimension === "freshness")?.points).toBe(0);
  });

  it("charges a page with no link preview both points, and one with only the text one (NS-594)", () => {
    const site = (code: string) =>
      gradeProfile(allOk.map((s) => (s.source === "site" ? ok("site", [finding(code)]) : s)));
    const none = site("site_no_open_graph");
    const half = site("site_no_og_image");
    expect(
      [none.fixes, half.fixes].map((f) =>
        f.map((x) => [x.kind === "finding" ? x.code : x.kind, x.impact]),
      ),
    ).toEqual([[["site_no_open_graph", 2]], [["site_no_og_image", 1]]]);
    expect([none.score, half.score]).toEqual([98, 99]);
  });

  it("names the profiles a keyword or consistency finding is about, in a fixed order", () => {
    const keywords = ok("keywords", [
      { code: "missing_keyword", subject: "Kubernetes", profile: "site" },
      { code: "missing_keyword", subject: "Kubernetes", profile: "resume" },
      { code: "missing_keyword", subject: "Go", profile: "resume" },
    ]);
    const grade = gradeProfile(allOk.map((s) => (s.source === "keywords" ? keywords : s)));
    expect(grade.fixes).toEqual([
      {
        kind: "finding",
        source: "keywords",
        code: "missing_keyword",
        dimension: "alignment",
        impact: 6,
        count: 3,
        subjects: ["Kubernetes", "Go"],
        profiles: ["resume", "site"],
      },
    ]);
  });

  it("leaves out a code that isn't its source's own rather than guess", () => {
    const grade = gradeProfile(
      allOk.map((s) =>
        s.source === "site" ? ok("site", [finding("github_no_bio"), finding("made_up")]) : s,
      ),
    );
    expect([grade.score, grade.fixes]).toEqual([100, []]);
  });

  it("never passes on a stored outcome that isn't on the fixed list", () => {
    const grade = gradeProfile([{ source: "site", outcome: "<b>odd</b>", findings: [] }]);
    expect(grade.fixes.find((f) => f.source === "site")).toEqual({
      kind: "check",
      source: "site",
      outcome: null,
      impact: 16,
    });
  });

  it("sorts fixes largest first, ties in the fixed order", () => {
    const grade = gradeProfile(
      allOk.map((s) =>
        s.source === "linkedin"
          ? ok("linkedin", [finding("linkedin_no_featured"), finding("linkedin_no_about")])
          : s.source === "site"
            ? ok("site", [finding("site_no_title")])
            : s,
      ),
    );
    expect(grade.fixes.map((f) => (f.kind === "finding" ? f.code : f.source))).toEqual([
      "linkedin_no_about",
      "linkedin_no_featured",
      "site_no_title",
    ]);
  });

  it("makes the fixes' impacts add up to what the score is missing, whatever was found", () => {
    // A fixed pseudo-random walk over many scan sets: every source checked or not, refused or
    // not, and any number of each of its findings.
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 300; round += 1) {
      const scans: GradeScan[] = [];
      for (const source of PROFILE_SCAN_SOURCES) {
        const roll = next(4);
        if (roll === 0) continue;
        if (roll === 1) {
          scans.push({ source, outcome: "unavailable", findings: [] });
          continue;
        }
        const findings = (PROFILE_FINDING_CODES[source] as readonly string[]).flatMap((code) =>
          Array.from({ length: next(7) }, (_, i) => finding(code, `s${i}`)),
        );
        scans.push(ok(source, findings));
      }
      const grade = gradeProfile(scans);
      expect(impacts(grade)).toBe(100 - grade.score);
      expect(grade.dimensions.every((d) => d.points >= 0 && d.points <= d.weight)).toBe(true);
    }
  });
});
