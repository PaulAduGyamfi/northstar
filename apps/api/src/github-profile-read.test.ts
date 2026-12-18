import { describe, expect, it } from "vitest";
import { createGitHubProfileReader } from "./github-profile-read.js";
import { createGitHubReader } from "./github-project-fetch.js";
import { createPublicGitHub, GITHUB_HOURLY_BUDGET } from "./github-public.js";

// The public GitHub profile read (NS-530 slice 6a) against a fake api.github.com. Invented
// account and repos only; no network.

type Answer = { status?: number; body?: unknown };

function fixture(answers: Record<string, Answer>) {
  const calls: string[] = [];
  const api = createPublicGitHub(
    {
      resolve: async (host) => {
        expect(host).toBe("api.github.com");
        return ["93.184.216.34"];
      },
      fetch: async (input, init) => {
        const url = new URL(String(input));
        calls.push(url.pathname + url.search);
        expect(new Headers(init?.headers).get("authorization")).toBeNull();
        expect(init?.credentials).toBe("omit");
        const answer = answers[url.pathname] ?? { status: 404, body: {} };
        return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
      },
    },
    () => 0,
  );
  return { api, calls, read: createGitHubProfileReader(api) };
}

const USER = {
  login: "Coder-Example",
  type: "User",
  bio: "Builds payment systems.",
  blog: "",
  name: "An Invented Name",
};
const REPO = {
  name: "ledger-tools",
  private: false,
  fork: false,
  archived: false,
  description: "Double-entry helpers.",
  license: { key: "mit" },
  topics: ["ledger"],
  homepage: "https://ledger.example.com",
  pushed_at: "2026-11-01T00:00:00Z",
};
const README_REPO = { ...REPO, name: "coder-example", license: null, topics: undefined };

describe("createGitHubProfileReader (NS-530 slice 6a)", () => {
  it("reads the profile and repos as the audit's facts, and asks for the profile README", async () => {
    const { read, calls } = fixture({
      "/users/coder-example": { body: USER },
      "/users/Coder-Example/repos": { body: [REPO, README_REPO] },
      "/repos/Coder-Example/coder-example/readme": { body: { content: "aGk=" } },
    });
    expect(await read("coder-example")).toEqual({
      ok: true,
      profile: {
        login: "Coder-Example",
        bio: "Builds payment systems.",
        blog: null,
        hasProfileReadme: true,
      },
      repos: [
        {
          name: "ledger-tools",
          description: "Double-entry helpers.",
          hasLicense: true,
          topics: ["ledger"],
          homepage: "https://ledger.example.com",
          pushedAt: "2026-11-01T00:00:00Z",
          fork: false,
          archived: false,
        },
        {
          name: "coder-example",
          description: "Double-entry helpers.",
          hasLicense: false,
          topics: [],
          homepage: "https://ledger.example.com",
          pushedAt: "2026-11-01T00:00:00Z",
          fork: false,
          archived: false,
        },
      ],
    });
    expect(calls).toEqual([
      "/users/coder-example",
      "/users/Coder-Example/repos?type=owner&sort=pushed&per_page=50",
      "/repos/Coder-Example/coder-example/readme",
    ]);
  });

  it("reads no profile README when the profile repo has none", async () => {
    const { read } = fixture({
      "/users/coder-example": { body: USER },
      "/users/Coder-Example/repos": { body: [README_REPO] },
    });
    expect(await read("coder-example")).toEqual({
      ok: true,
      profile: {
        login: "Coder-Example",
        bio: "Builds payment systems.",
        blog: null,
        hasProfileReadme: false,
      },
      repos: [expect.objectContaining({ name: "coder-example" })],
    });
  });

  it("asks for no README when the account has no profile repo", async () => {
    const { read, calls } = fixture({
      "/users/coder-example": { body: USER },
      "/users/Coder-Example/repos": { body: [REPO] },
    });
    expect(await read("coder-example")).toEqual({
      ok: true,
      profile: {
        login: "Coder-Example",
        bio: "Builds payment systems.",
        blog: null,
        hasProfileReadme: false,
      },
      repos: [expect.objectContaining({ name: "ledger-tools" })],
    });
    expect(calls).toHaveLength(2);
  });

  it("refuses a username GitHub can't have without asking anything", async () => {
    const { read, calls } = fixture({});
    expect(await read("../orgs/example")).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
  });

  it("answers not_public for an account GitHub doesn't show", async () => {
    const { read } = fixture({});
    expect(await read("coder-example")).toEqual({ ok: false, reason: "not_public" });
  });

  it("answers rate_limit when GitHub limits the read", async () => {
    const { read } = fixture({ "/users/coder-example": { status: 403 } });
    expect(await read("coder-example")).toEqual({ ok: false, reason: "rate_limit" });
  });

  it("answers github_response for an organization or an unexpected shape", async () => {
    const { read } = fixture({
      "/users/coder-example": { body: { ...USER, type: "Organization" } },
    });
    expect(await read("coder-example")).toEqual({ ok: false, reason: "github_response" });
  });

  it("refuses an answered login that isn't a username, asking nothing more", async () => {
    const { read, calls } = fixture({ "/users/coder-example": { body: { ...USER, login: ".." } } });
    expect(await read("coder-example")).toEqual({ ok: false, reason: "github_response" });
    expect(calls).toEqual(["/users/coder-example"]);
  });

  it("answers github_response when GitHub's answer is over the size cap", async () => {
    const { read } = fixture({
      "/users/coder-example": { body: { ...USER, bio: "x".repeat(600 * 1024) } },
    });
    expect(await read("coder-example")).toEqual({ ok: false, reason: "github_response" });
  });

  it("fails the read when the README request fails for another reason than a 404", async () => {
    const { read } = fixture({
      "/users/coder-example": { body: USER },
      "/users/Coder-Example/repos": { body: [README_REPO] },
      "/repos/Coder-Example/coder-example/readme": { status: 503 },
    });
    expect(await read("coder-example")).toEqual({ ok: false, reason: "github_busy" });
  });

  it("shares the hourly budget with the project reader", async () => {
    const { api, read } = fixture({ "/users/coder-example": { body: USER } });
    const projects = createGitHubReader({ resolve: async () => [], fetch }, () => 0, api);
    // Spend the shared client's budget (these requests 404 here).
    for (let i = 0; i < GITHUB_HOURLY_BUDGET; i++) {
      await api.request("/repos/example/project").catch(() => undefined);
    }
    expect(await read("coder-example")).toEqual({ ok: false, reason: "rate_limit" });
    expect(await projects("https://github.com/example/project", null)).toEqual({
      ok: false,
      reason: "rate_limit",
    });
  });
});
