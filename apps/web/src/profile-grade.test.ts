import { describe, expect, it } from "vitest";
import {
  fixWords,
  type GradeFixView,
  impactWords,
  listWords,
  scoreLine,
  WORDED_CODES,
} from "./profile-grade";

// Every finding code the API can send (packages/domain's PROFILE_FINDING_CODES). The web app
// doesn't import the domain, so the list is written out here: a new code fails this test until
// it has words.
const CODES = [
  "site_not_https",
  "site_no_title",
  "site_no_description",
  "site_no_open_graph",
  "site_no_person_schema",
  "site_no_profile_links",
  "site_no_resume_link",
  "site_no_contact",
  "github_no_profile_readme",
  "github_no_bio",
  "github_no_public_repos",
  "github_repo_no_description",
  "github_repo_no_license",
  "github_repo_no_topics",
  "github_repo_stale",
  "github_no_demo_links",
  "linkedin_no_headline",
  "linkedin_no_about",
  "linkedin_no_featured",
  "linkedin_few_skills",
  "employer_mismatch",
  "title_mismatch",
  "date_mismatch",
  "missing_keyword",
];

const finding = (code: string, more: Partial<GradeFixView> = {}): GradeFixView =>
  ({
    kind: "finding",
    source: "github",
    code,
    dimension: "credibility",
    impact: 2,
    count: 1,
    subjects: [],
    profiles: [],
    ...more,
  }) as GradeFixView;

describe("profile grade words", () => {
  it("words every finding code the grade can send", () => {
    expect([...WORDED_CODES].sort()).toEqual([...CODES].sort());
  });

  it("leaves out a code it doesn't know rather than show it", () => {
    expect(fixWords(finding("made_up_code"))).toBeNull();
  });

  it("names one project, or how many and which", () => {
    expect([
      fixWords(finding("github_repo_no_license", { subjects: ["ledger-tools"] })),
      fixWords(finding("github_repo_stale", { count: 3, subjects: ["a", "b", "c"] })),
      fixWords(finding("github_repo_no_topics", { count: 12, subjects: [] })),
    ]).toEqual([
      "Add a license to ledger-tools.",
      "Update or archive 3 projects: a, b and c.",
      "Add topics to 12 projects.",
    ]);
  });

  it("names the keywords and the profiles that miss them", () => {
    expect(
      fixWords(
        finding("missing_keyword", {
          source: "keywords",
          count: 2,
          subjects: ["Kubernetes", "Go"],
          profiles: ["resume", "site"],
        }),
      ),
    ).toBe(
      "Mention Kubernetes and Go on your resume and your website. Jobs you match ask for them.",
    );
  });

  it("words a check that never ran and one that was refused", () => {
    const check = (source: string, outcome: string | null) =>
      ({ kind: "check", source, outcome, impact: 31 }) as GradeFixView;
    expect([
      fixWords(check("github", null)),
      fixWords(check("github", "not_public")),
      fixWords(check("consistency", "no_record")),
      impactWords(check("github", null)),
      impactWords(finding("github_no_bio")),
    ]).toEqual([
      "Check your GitHub profile.",
      "Make your GitHub projects public, then check again.",
      "Add your past jobs, then check your profiles agree.",
      "Up to +31",
      "+2",
    ]);
  });

  it("says the score with its letter", () => {
    const grade = (score: number, letter: "A" | "C" | "F") => ({
      score,
      letter,
      dimensions: [],
      fixes: [],
    });
    expect([
      scoreLine(grade(93, "A")),
      scoreLine(grade(72, "C")),
      scoreLine(grade(12, "F")),
    ]).toEqual(["93 out of 100, an A", "72 out of 100, a C", "12 out of 100, an F"]);
  });

  it("joins a list in plain words", () => {
    expect([
      listWords([]),
      listWords(["a"]),
      listWords(["a", "b"]),
      listWords(["a", "b", "c"]),
    ]).toEqual(["", "a", "a and b", "a, b and c"]);
  });
});
