import { ProfileFinding } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { Mismatch } from "../facts.js";
import {
  consistencyFindings,
  keywordFindings,
  MAX_TARGET_KEYWORDS,
  targetKeywords,
} from "./compare.js";

// Synthetic mismatches from `checkEmploymentFacts` (invented employers).
const mismatch = (over: Partial<Mismatch>): Mismatch => ({
  source: "linkedin",
  employer: "Initech",
  title: "Engineer",
  field: "title",
  official: "Senior Engineer",
  claimed: "Engineer",
  ...over,
});

describe("consistencyFindings (NS-530, PRF-004)", () => {
  it("names the profile and employer for each kind of mismatch", () => {
    expect(
      consistencyFindings([
        mismatch({ source: "resume", field: "employer", employer: "Initrode" }),
        mismatch({ source: "linkedin", field: "title" }),
        mismatch({ source: "site", field: "start" }),
      ]),
    ).toEqual([
      { source: "consistency", code: "employer_mismatch", subject: "Initrode", profile: "resume" },
      { source: "consistency", code: "title_mismatch", subject: "Initech", profile: "linkedin" },
      { source: "consistency", code: "date_mismatch", subject: "Initech", profile: "site" },
    ]);
  });

  it("gives one date finding however many of a role's dates disagree", () => {
    expect(
      consistencyFindings([
        mismatch({ field: "start" }),
        mismatch({ field: "end" }),
        mismatch({ field: "current" }),
      ]),
    ).toHaveLength(1);
  });

  it("leaves out an application form's mismatches", () => {
    expect(consistencyFindings([mismatch({ source: "application_form" })])).toEqual([]);
  });

  it("keeps an employer name only as a plain subject", () => {
    const [finding] = consistencyFindings([mismatch({ employer: "Init\u202eech\nCorp" })]);
    expect(finding?.subject).toBe("Init ech Corp");
    expect(ProfileFinding.safeParse(finding).success).toBe(true);
  });
});

// Synthetic target jobs: requirement lines and descriptions, invented.
const JOBS = [
  ["5+ years with PostgreSQL and Kafka", "We use Go and TypeScript."],
  ["Experience with Kafka", "Strong TypeScript"],
  ["Kafka at scale", "Ready to go live with new services"],
];

describe("targetKeywords (NS-530, PRF-005)", () => {
  it("orders the technologies by how many jobs name them, a capital needed for everyday words", () => {
    // Kafka in 3 jobs, TypeScript in 2, then Go and PostgreSQL in 1 each, in the list's own
    // order; "go live" isn't the language.
    expect(targetKeywords(JOBS)).toEqual(["Kafka", "TypeScript", "Go", "PostgreSQL"]);
  });

  it("never offers more than the limit, nor a word that isn't a known technology", () => {
    const many = [["Python, Java, Go, Rust, Ruby, Scala, Kotlin, Swift, PHP, Elixir, C#, C++"]];
    const words = targetKeywords([
      ...many,
      ["AWS, GCP, Azure, Docker, Kubernetes, Terraform, React, Vue, Angular, Node.js"],
      ["Synergy and rockstar ninjas"],
    ]);
    expect(words).toHaveLength(MAX_TARGET_KEYWORDS);
    // 22 named once each: the first 15 in STACK_TERMS' own order; "Synergy" is no term.
    expect(words).toEqual([
      "Node.js",
      "React",
      "Vue",
      "Angular",
      "Python",
      "Go",
      "Rust",
      "Java",
      "Kotlin",
      "Scala",
      "Swift",
      "Ruby",
      "PHP",
      "C#",
      "C++",
    ]);
  });
});

describe("keywordFindings (NS-530, PRF-005)", () => {
  it("names each keyword a profile's text never mentions, per profile", () => {
    expect(
      keywordFindings(
        ["Kafka", "Go"],
        [
          { profile: "linkedin", text: "Backend engineer: Kafka pipelines." },
          { profile: "github", text: "ready to go" },
        ],
      ),
    ).toEqual([
      { source: "keywords", code: "missing_keyword", subject: "Go", profile: "linkedin" },
      { source: "keywords", code: "missing_keyword", subject: "Kafka", profile: "github" },
      { source: "keywords", code: "missing_keyword", subject: "Go", profile: "github" },
    ]);
  });

  it("skips a profile with no text, whose own check covers it", () => {
    expect(keywordFindings(["Kafka"], [{ profile: "site", text: "  " }])).toEqual([]);
  });

  it("counts a keyword a profile lists as a lowercase tag, as GitHub keeps topics", () => {
    expect(
      keywordFindings(
        ["Kafka", "Go"],
        [{ profile: "github", text: "Stream tools", tags: ["kafka"] }],
      ),
    ).toEqual([{ source: "keywords", code: "missing_keyword", subject: "Go", profile: "github" }]);
  });

  it("checks a profile with tags but no text", () => {
    expect(keywordFindings(["Go"], [{ profile: "linkedin", text: "", tags: ["Rust"] }])).toEqual([
      { source: "keywords", code: "missing_keyword", subject: "Go", profile: "linkedin" },
    ]);
  });

  it("drops a keyword that isn't one of the fixed stack terms", () => {
    expect(
      keywordFindings(["Alex Example's secret project"], [{ profile: "resume", text: "Go" }]),
    ).toEqual([]);
  });

  it("answers only valid keyword findings", () => {
    const all = keywordFindings(targetKeywords(JOBS), [{ profile: "resume", text: "Kafka" }]);
    expect(all).toHaveLength(3);
    for (const f of all) expect(ProfileFinding.safeParse(f).success).toBe(true);
  });
});

describe("keyword aliases (NS-566, PRF-005)", () => {
  it("counts each spelling of a technology as one keyword, by its fixed name", () => {
    expect(targetKeywords([["Postgres experience"], ["PostgreSQL at scale"], ["k8s"]])).toEqual([
      "PostgreSQL",
      "Kubernetes",
    ]);
  });

  it("reads a profile's other spelling as the keyword, either way round", () => {
    expect(
      keywordFindings(
        ["PostgreSQL", "Kubernetes"],
        [{ profile: "resume", text: "Ran Postgres on K8s." }],
      ),
    ).toEqual([]);
    expect(
      keywordFindings(targetKeywords([["Postgres"]]), [{ profile: "site", text: "PostgreSQL" }]),
    ).toEqual([]);
  });

  it("counts a tag that is exactly another spelling, and nothing that only contains one", () => {
    expect(
      keywordFindings(
        ["Kubernetes", "JavaScript"],
        [{ profile: "github", text: "Tools", tags: ["k8s", "node.js"] }],
      ),
    ).toEqual([
      { source: "keywords", code: "missing_keyword", subject: "JavaScript", profile: "github" },
    ]);
  });

  it("never merges names that only look alike", () => {
    expect(
      keywordFindings(
        ["JavaScript", "Angular", "Kafka"],
        [{ profile: "linkedin", text: "Java and Node.js services; an AngularJS app; Postgres." }],
      ),
    ).toEqual([
      { source: "keywords", code: "missing_keyword", subject: "JavaScript", profile: "linkedin" },
      { source: "keywords", code: "missing_keyword", subject: "Angular", profile: "linkedin" },
      { source: "keywords", code: "missing_keyword", subject: "Kafka", profile: "linkedin" },
    ]);
  });
});
