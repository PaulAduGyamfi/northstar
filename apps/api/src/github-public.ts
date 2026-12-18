import { type FetchDeps, safeFetch } from "@northstar/sources";

// The public GitHub API, unauthenticated (NS-448, ADR-0065; shared with NS-530's profile read):
// https://api.github.com only, no cookie, token or extension key, at most 40 requests a sliding
// hour across every reader built on one instance, 5 s and 512 KiB a request. Every redirect hop
// still passes safeFetch's DNS and address checks and this fixed-host check.

export type GitHubReadError =
  | "not_public"
  | "rate_limit"
  | "unavailable"
  | "github_network"
  | "github_busy"
  | "github_response";

export class GitHubReadFailure extends Error {
  constructor(readonly reason: GitHubReadError) {
    super(reason);
  }
}

// Requests a sliding hour, for all readers sharing one instance (GitHub allows 60 unauthenticated).
export const GITHUB_HOURLY_BUDGET = 40;

export type PublicGitHub = { request: (path: string) => Promise<unknown> };

export function createPublicGitHub(deps: FetchDeps, now: () => number = Date.now): PublicGitHub {
  const requests: number[] = [];
  const publicDeps: FetchDeps = {
    resolve: async (host) => {
      // Empty addresses make safeFetch reject foreign redirects without retrying DNS.
      if (host !== "api.github.com") return [];
      return deps.resolve(host);
    },
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (
        url.protocol !== "https:" ||
        url.hostname !== "api.github.com" ||
        url.port ||
        url.username ||
        url.password
      )
        throw new GitHubReadFailure("unavailable");
      while (requests[0] !== undefined && requests[0] <= now() - 3_600_000) requests.shift();
      if (requests.length >= GITHUB_HOURLY_BUDGET) throw new GitHubReadFailure("rate_limit");
      requests.push(now());
      return deps.fetch(input, {
        ...init,
        credentials: "omit",
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "Northstar-public-project-sync",
        },
        signal: AbortSignal.any([
          ...(init?.signal ? [init.signal] : []),
          AbortSignal.timeout(5000),
        ]),
      });
    },
  };
  return {
    request: async (path) => {
      const res = await safeFetch(publicDeps, `https://api.github.com${path}`, {
        maxBytes: 512 * 1024,
      });
      if (res.status === 403 || res.status === 429) throw new GitHubReadFailure("rate_limit");
      if (res.status === 404 || res.status === 401) throw new GitHubReadFailure("not_public");
      if (res.status >= 500) throw new GitHubReadFailure("github_busy");
      if (res.status !== 200) throw new GitHubReadFailure("unavailable");
      return JSON.parse(res.body) as unknown;
    },
  };
}
