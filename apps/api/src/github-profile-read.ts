import { GitHubUsername } from "@northstar/domain";
import { FetchRefused, type GitHubProfileFacts, type GitHubRepoFacts } from "@northstar/sources";
import { z } from "zod";
import { type GitHubReadError, GitHubReadFailure, type PublicGitHub } from "./github-public.js";

// The public GitHub profile read (NS-530 slice 6a, PRF-001, ADR-0065): the user's own public
// account, their public repos and whether `<login>/<login>` has a README (GitHub's profile
// README). At most three requests, through the shared public client and its hourly budget. Only
// the facts auditGitHub asks about leave here: never a README's text, a commit or a real name.

export type GitHubProfileRead =
  | { ok: true; profile: GitHubProfileFacts; repos: GitHubRepoFacts[] }
  | { ok: false; reason: "invalid" | GitHubReadError };

// The repos listed: one page, the most recently pushed first (the audit looks at 20 of them).
// 50, not 100: GitHub's full repo objects run to several KB each, and the client caps an answer
// at 512 KiB.
const REPOS_PER_PAGE = 50;

const User = z.object({
  // Checked as a username: the answered login goes into the next requests' paths.
  login: GitHubUsername,
  // Organizations have no profile to scan.
  type: z.literal("User"),
  bio: z.string().max(10_000).nullable(),
  blog: z.string().max(2_000).nullable(),
});
const Repo = z.object({
  name: z.string().min(1).max(200),
  private: z.literal(false),
  fork: z.boolean(),
  archived: z.boolean(),
  description: z.string().max(10_000).nullable(),
  license: z.object({}).passthrough().nullable(),
  topics: z.array(z.string().max(100)).max(50).optional(),
  homepage: z.string().max(2_000).nullable(),
  pushed_at: z.string().nullable(),
});

export function createGitHubProfileReader(api: PublicGitHub) {
  return async (rawUsername: string): Promise<GitHubProfileRead> => {
    const username = GitHubUsername.safeParse(rawUsername);
    if (!username.success) return { ok: false, reason: "invalid" };
    const name = encodeURIComponent(username.data);
    try {
      const user = User.parse(await api.request(`/users/${name}`));
      // The canonical login GitHub answered with, so a case-changed name reads the same account.
      const login = encodeURIComponent(user.login);
      const repos = z
        .array(Repo)
        .max(REPOS_PER_PAGE)
        .parse(
          await api.request(
            `/users/${login}/repos?type=owner&sort=pushed&per_page=${REPOS_PER_PAGE}`,
          ),
        );
      // The profile README lives in `<login>/<login>`: ask only when that repo is listed.
      const readmeRepo = repos.find((r) => r.name.toLowerCase() === user.login.toLowerCase());
      let hasProfileReadme = false;
      if (readmeRepo) {
        try {
          await api.request(`/repos/${login}/${encodeURIComponent(readmeRepo.name)}/readme`);
          hasProfileReadme = true;
        } catch (error) {
          // A 404 is "no README"; anything else fails the read like the first two requests.
          if (!(error instanceof GitHubReadFailure && error.reason === "not_public")) throw error;
        }
      }
      return {
        ok: true,
        profile: {
          login: user.login,
          bio: user.bio,
          // GitHub keeps an empty website as "".
          blog: user.blog === "" ? null : user.blog,
          hasProfileReadme,
        },
        repos: repos.map((r) => ({
          name: r.name,
          description: r.description,
          hasLicense: r.license !== null,
          topics: r.topics ?? [],
          homepage: r.homepage,
          pushedAt: r.pushed_at,
          fork: r.fork,
          archived: r.archived,
        })),
      };
    } catch (error) {
      return {
        ok: false,
        reason:
          error instanceof GitHubReadFailure
            ? error.reason
            : error instanceof SyntaxError ||
                error instanceof z.ZodError ||
                // An answer over the size cap is GitHub answering, not GitHub being unreachable.
                (error instanceof FetchRefused && error.code === "too_large")
              ? "github_response"
              : // safeFetch's refusals and network errors: GitHub couldn't be reached safely.
                "github_network",
      };
    }
  };
}
