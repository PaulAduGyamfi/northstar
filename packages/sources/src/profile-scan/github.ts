import { findingSubject, type ProfileFinding } from "@northstar/domain";

// The GitHub check (NS-530 slice 2, PRF-001): plain code over what the public GitHub client read
// about the user's own profile (slice 6 reads it). It answers fixed codes; a repo's name is the
// only text it keeps, as a finding's subject, cut to plain text by `findingSubject`. A bio,
// README or description is only ever asked "is there one", never kept.

// The user's public profile, as the client reads it.
export type GitHubProfileFacts = {
  bio: string | null;
  // The profile's own website field.
  blog: string | null;
  // Whether `<user>/<user>` has a README, GitHub's profile README.
  hasProfileReadme: boolean;
};

// One public repo, as the client reads it.
export type GitHubRepoFacts = {
  name: string;
  description: string | null;
  hasLicense: boolean;
  topics: readonly string[];
  homepage: string | null;
  pushedAt: string | null;
  fork: boolean;
  archived: boolean;
};

// The repos looked at, most recently pushed first: a recruiter reads the top of the list.
export const MAX_AUDITED_REPOS = 20;
// A repo with no push for this long reads as stale.
export const STALE_AFTER_DAYS = 365;
const DAY_MS = 86_400_000;

const blank = (s: string | null): boolean => s === null || s.trim() === "";

// An https link with a host: a homepage or website field that can be shown as a demo.
function isLink(s: string | null): boolean {
  if (blank(s)) return false;
  try {
    const url = new URL((s ?? "").trim());
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
}

// When a repo was last pushed, as epoch ms, or null when unknown or unreadable.
function pushedMs(repo: GitHubRepoFacts): number | null {
  if (repo.pushedAt === null) return null;
  const ms = Date.parse(repo.pushedAt);
  return Number.isNaN(ms) ? null : ms;
}

// The user's own work: not forks, not archived, newest push first, at most MAX_AUDITED_REPOS.
function ownRepos(repos: readonly GitHubRepoFacts[]): GitHubRepoFacts[] {
  // Each push date is parsed once, not on every comparison.
  return repos
    .filter((r) => !r.fork && !r.archived)
    .map((repo) => ({ repo, at: pushedMs(repo) ?? 0 }))
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_AUDITED_REPOS)
    .map((r) => r.repo);
}

// The findings for a profile and its public repos at `now`.
export function auditGitHub(
  profile: GitHubProfileFacts,
  repos: readonly GitHubRepoFacts[],
  now: Date,
): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  const add = (code: ProfileFinding["code"], subject: string | null = null) =>
    findings.push({ source: "github", code, subject, profile: null });

  if (!profile.hasProfileReadme) add("github_no_profile_readme");
  if (blank(profile.bio)) add("github_no_bio");

  const own = ownRepos(repos);
  if (own.length === 0) {
    add("github_no_public_repos");
  } else {
    for (const repo of own) {
      const name = findingSubject(repo.name);
      if (blank(repo.description)) add("github_repo_no_description", name);
      if (!repo.hasLicense) add("github_repo_no_license", name);
      if (repo.topics.length === 0) add("github_repo_no_topics", name);
      const pushed = pushedMs(repo);
      if (pushed === null || now.getTime() - pushed > STALE_AFTER_DAYS * DAY_MS) {
        add("github_repo_stale", name);
      }
    }
  }
  if (!isLink(profile.blog) && !own.some((r) => isLink(r.homepage))) add("github_no_demo_links");
  return findings;
}
