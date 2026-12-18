import { ProfileFinding } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { auditGitHub, type GitHubRepoFacts, MAX_AUDITED_REPOS } from "./github.js";

// Synthetic public profile and repos (invented user, example.com links).
const NOW = new Date("2026-12-18T12:00:00Z");
const PROFILE = {
  login: "alex-example",
  bio: "Backend engineer.",
  blog: "https://alex.example.com",
  hasProfileReadme: true,
};
const repo = (over: Partial<GitHubRepoFacts> = {}): GitHubRepoFacts => ({
  name: "payments-ledger",
  description: "A double-entry ledger service.",
  hasLicense: true,
  topics: ["postgres", "typescript"],
  homepage: "https://ledger.example.com",
  pushedAt: "2026-11-01T00:00:00Z",
  fork: false,
  archived: false,
  ...over,
});
const found = (profile = PROFILE, repos = [repo()]) =>
  auditGitHub(profile, repos, NOW).map((f) => [f.code, f.subject]);

describe("auditGitHub (NS-530, PRF-001)", () => {
  it("finds nothing on a complete profile with a fresh, described repo", () => {
    expect(found()).toEqual([]);
  });

  it("finds a missing profile README and a blank bio", () => {
    expect(found({ ...PROFILE, bio: "  ", hasProfileReadme: false })).toEqual([
      ["github_no_profile_readme", null],
      ["github_no_bio", null],
    ]);
  });

  it("names each repo missing a description, license or topics", () => {
    expect(found(PROFILE, [repo({ description: null, hasLicense: false, topics: [] })])).toEqual([
      ["github_repo_no_description", "payments-ledger"],
      ["github_repo_no_license", "payments-ledger"],
      ["github_repo_no_topics", "payments-ledger"],
    ]);
  });

  it("reads a repo pushed over a year ago, or never, as stale", () => {
    expect(
      found(PROFILE, [
        repo({ name: "old", pushedAt: "2025-11-01T00:00:00Z" }),
        repo({ name: "unknown", pushedAt: null }),
        repo({ name: "fresh", pushedAt: "2026-12-01T00:00:00Z" }),
      ]),
    ).toEqual([
      ["github_repo_stale", "old"],
      ["github_repo_stale", "unknown"],
    ]);
  });

  it("reads a website or homepage with no scheme as an https link", () => {
    expect(
      found({ ...PROFILE, blog: "alex.example.com" }, [repo({ homepage: "ledger.example.com" })]),
    ).toEqual([]);
  });

  it("leaves the profile README's own repo out of the projects", () => {
    expect(
      found(PROFILE, [repo(), repo({ name: "Alex-Example", description: null, topics: [] })]),
    ).toEqual([]);
  });

  it("reads a repo pushed exactly a year ago as fresh, and a day more as stale", () => {
    expect(
      found(PROFILE, [
        repo({ name: "year", pushedAt: "2025-12-18T12:00:00Z" }),
        repo({ name: "year-and-a-day", pushedAt: "2025-12-17T12:00:00Z" }),
      ]),
    ).toEqual([["github_repo_stale", "year-and-a-day"]]);
  });

  it("puts repos with no push date last when the limit cuts the list", () => {
    const dated = Array.from({ length: MAX_AUDITED_REPOS }, (_, i) =>
      repo({ name: `dated-${i}`, description: null }),
    );
    const names = auditGitHub(
      PROFILE,
      [repo({ name: "undated", pushedAt: null }), ...dated],
      NOW,
    ).map((f) => f.subject);
    expect(names).not.toContain("undated");
  });

  it("leaves forks and archived repos out, so only forks reads as no public repos", () => {
    expect(found(PROFILE, [repo({ fork: true }), repo({ archived: true })])).toEqual([
      ["github_no_public_repos", null],
    ]);
  });

  it("finds no demo link when neither the profile nor a repo links to an https site", () => {
    expect(
      found({ ...PROFILE, blog: "http://alex.example.com" }, [repo({ homepage: "javascript:x" })]),
    ).toEqual([["github_no_demo_links", null]]);
  });

  it("looks at the most recently pushed repos only, up to the limit", () => {
    const many = Array.from({ length: MAX_AUDITED_REPOS + 5 }, (_, i) =>
      repo({
        name: `repo-${i}`,
        description: null,
        pushedAt: new Date(NOW.getTime() - i * 86_400_000).toISOString(),
      }),
    );
    const names = auditGitHub(PROFILE, many, NOW).map((f) => f.subject);
    expect(names).toHaveLength(MAX_AUDITED_REPOS);
    expect(names[0]).toBe("repo-0");
    expect(names).not.toContain(`repo-${MAX_AUDITED_REPOS}`);
  });

  it("keeps a repo name only as a plain subject, never hidden characters", () => {
    const [finding] = auditGitHub(PROFILE, [repo({ name: "led\u202eger", description: "" })], NOW);
    expect(finding).toEqual({
      source: "github",
      code: "github_repo_no_description",
      subject: "led ger",
      profile: null,
    });
  });

  it("answers only valid github findings", () => {
    const all = auditGitHub(
      { login: "alex-example", bio: null, blog: null, hasProfileReadme: false },
      [repo({ description: null, hasLicense: false, topics: [], pushedAt: null, homepage: null })],
      NOW,
    );
    expect(all).toHaveLength(7);
    for (const f of all) expect(ProfileFinding.safeParse(f).success).toBe(true);
  });
});
