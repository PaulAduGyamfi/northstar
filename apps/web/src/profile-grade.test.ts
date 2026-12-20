import { describe, expect, it } from "vitest";
import {
  checkResultWords,
  fixWords,
  type GradeFixView,
  impactWords,
  lastCheckLine,
  linkedinBody,
  listWords,
  MAX_LINKEDIN_FILE_CHARS,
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
  "site_no_og_image",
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

  it("names one project, or how many and which, and says when the list is cut short", () => {
    expect([
      fixWords(finding("github_repo_no_license", { subjects: ["ledger-tools"] })),
      fixWords(finding("github_repo_stale", { count: 3, subjects: ["a", "b", "c"] })),
      fixWords(finding("github_repo_no_topics", { count: 12, subjects: [] })),
      fixWords(finding("github_repo_no_description", { count: 1, subjects: [] })),
      fixWords(finding("github_repo_stale", { count: 12, subjects: ["a", "b"] })),
    ]).toEqual([
      "Add a license to ledger-tools.",
      "Update or archive 3 projects: a, b and c.",
      "Add topics to 12 projects.",
      "Add a description to 1 project.",
      "Update or archive 12 projects, including a and b.",
    ]);
  });

  it("names the employer a title or date differs at", () => {
    expect(
      fixWords(
        finding("title_mismatch", {
          source: "consistency",
          subjects: ["Acme"],
          profiles: ["linkedin"],
        }),
      ),
    ).toBe("Make your job titles at Acme on LinkedIn match your past jobs.");
  });

  it("says it for one keyword missing from two profiles, and such as for a cut list", () => {
    const keyword = (subjects: string[], count: number) =>
      fixWords(
        finding("missing_keyword", {
          source: "keywords",
          count,
          subjects,
          profiles: ["resume", "site"],
        }),
      );
    expect([
      keyword(["Kubernetes"], 2),
      keyword(
        Array.from({ length: 10 }, (_, i) => `k${i}`),
        30,
      )?.startsWith("Mention skills such as k0"),
    ]).toEqual([
      "Mention Kubernetes on your resume and your website. Jobs you match ask for it.",
      true,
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
      impactWords(finding("github_repo_no_topics", { impact: 1 })),
    ]).toEqual([
      "Check your GitHub profile.",
      "Northstar couldn't find that GitHub name. Check the spelling, then check again.",
      "Add your past jobs, then check your profiles agree.",
      "Up to +31 points",
      "+2 points",
      "+1 point",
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

describe("the check forms' words", () => {
  const scan = (outcome: string, findings: number) => ({
    source: "github" as const,
    outcome,
    scannedAt: "2026-12-18T10:00:00.000Z",
    findings: Array.from({ length: findings }, () => ({})),
  });

  it("says when each check last ran, in words and never as a raw date", () => {
    expect([
      lastCheckLine(undefined),
      lastCheckLine(scan("ok", 0)),
      lastCheckLine(scan("ok", 3)),
      lastCheckLine(scan("not_public", 0)),
    ]).toEqual([
      "Not checked yet.",
      "Last checked Dec 18, 2026. Nothing to fix.",
      "Last checked Dec 18, 2026. Found 3 things to fix.",
      "Last tried Dec 18, 2026, but it didn't finish.",
    ]);
  });

  it("words a check's answer from its status and outcome, never the server's text", () => {
    expect([
      checkResultWords(200, { outcome: "ok", findings: [] }),
      checkResultWords(200, { outcome: "ok", findings: [{}] }),
      checkResultWords(200, { outcome: "rate_limit", findings: [] }),
      checkResultWords(400, { error: "secret detail" }),
      checkResultWords(401, null),
      checkResultWords(413, null),
      checkResultWords(503, { error: "unavailable" }),
      checkResultWords(200, { surprise: true }),
    ]).toEqual([
      "Checked. Nothing to fix here.",
      "Checked. Northstar found 1 thing to fix.",
      "This check didn't finish. Your grade says what to do next.",
      "Northstar couldn't use what you entered. Check it, then try again.",
      "You've been signed out. Sign in again, then try again.",
      "That file is too big. Use the one from your LinkedIn data.",
      "Northstar couldn't save the check. Try again in a minute.",
      "Northstar couldn't do this right now. Try again in a minute.",
    ]);
  });
});

describe("the LinkedIn check's request", () => {
  it("asks for Profile.csv first, sends Skills.csv only when chosen, and refuses a file too big", () => {
    const big = "x".repeat(MAX_LINKEDIN_FILE_CHARS + 1);
    expect([
      linkedinBody(null, null),
      linkedinBody("First Name,Last Name", null),
      linkedinBody("First Name,Last Name", "Name\nGo"),
      linkedinBody(big, null),
      linkedinBody("First Name", big),
    ]).toEqual([
      { problem: "Choose the Profile.csv file first." },
      { body: { profile: "First Name,Last Name" } },
      { body: { profile: "First Name,Last Name", skills: "Name\nGo" } },
      { problem: "Profile.csv is too big." },
      { problem: "Skills.csv is too big." },
    ]);
    // Left out, not sent as undefined: the API's field is optional, not nullable.
    expect(Object.keys((linkedinBody("a", null) as { body: object }).body)).toEqual(["profile"]);
  });
});
