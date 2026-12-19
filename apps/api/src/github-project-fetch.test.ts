import { describe, expect, it } from "vitest";
import { createGitHubReader, resolveGitHubHost } from "./github-project-fetch.js";

const URL = "https://github.com/example/project";
const SHA = "a".repeat(40);
function fixture(
  over: {
    fork?: boolean;
    author?: string;
    merge?: boolean;
    missing?: boolean;
    failures?: number;
    redirect?: boolean;
    oversized?: boolean;
    mismatch?: boolean;
    attributionFailed?: boolean;
    files?: { filename: string; additions: number; status?: string; patch?: string }[];
    now?: () => number;
  } = {},
) {
  const calls: string[] = [];
  const reader = createGitHubReader(
    {
      resolve: async (host) => {
        expect(host).toBe("api.github.com");
        return ["93.184.216.34"];
      },
      fetch: async (input, init) => {
        const url = new globalThis.URL(String(input));
        calls.push(url.pathname + url.search);
        if (calls.length <= (over.failures ?? 0)) return new Response("busy", { status: 503 });
        expect(url.hostname).toBe("api.github.com");
        expect(new Headers(init?.headers).get("authorization")).toBeNull();
        expect(init?.credentials).toBe("omit");
        if (over.redirect)
          return new Response(null, {
            status: 302,
            headers: { location: "https://evil.example/data" },
          });
        if (over.oversized) return new Response("x".repeat(513 * 1024));
        if (over.attributionFailed && url.pathname.endsWith("/commits"))
          return new Response("{}", { status: 429 });
        if (over.missing) return new Response("{}", { status: 404 });
        const body = url.pathname.endsWith("/languages")
          ? { TypeScript: 100, Python: 30 }
          : url.pathname.endsWith(`/commits/${SHA}`)
            ? {
                sha: over.mismatch ? "b".repeat(40) : SHA,
                author: { login: over.author ?? "coder" },
                parents: over.merge ? [{ sha: SHA }, { sha: SHA }] : [],
                files: over.files ?? [
                  { filename: "src/main.ts", additions: 4 },
                  { filename: "vendor/a.py", additions: 7 },
                ],
              }
            : url.pathname.endsWith("/commits")
              ? [{ sha: SHA, author: { login: over.author ?? "coder" } }]
              : {
                  private: false,
                  fork: over.fork ?? false,
                  full_name: "example/project",
                  stargazers_count: 12,
                  forks_count: 3,
                  pushed_at: null,
                };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
    over.now,
  );
  return { reader, calls };
}
describe("bounded public GitHub metadata and attribution", () => {
  it("syncs stats without crediting a repository owner or fetching commits", async () => {
    const { reader, calls } = fixture();
    expect(await reader(URL, null)).toMatchObject({
      ok: true,
      snapshot: { username: null, commits: [], attribution: "none", stars: 12 },
    });
    expect(calls).toHaveLength(2);
    expect(await reader(URL, "coder")).toMatchObject({ snapshot: { attribution: "matched" } });
  });
  it("uses real attributed changed files and keeps repository language mix separate", async () => {
    const { reader, calls } = fixture();
    const result = await reader(URL, "coder");
    expect(result).toMatchObject({
      ok: true,
      snapshot: {
        stars: 12,
        languages: [
          { name: "TypeScript", bytes: 100 },
          { name: "Python", bytes: 30 },
        ],
        commits: [{ sha: SHA, languages: ["TypeScript"] }],
        attribution: "matched",
      },
    });
    expect(calls).toHaveLength(4);
    expect(await reader(URL, "coder")).toMatchObject({ ok: true, cached: true });
    expect(calls).toHaveLength(4);
  });
  it("keeps only deduplicated skill names from attributed additions", async () => {
    const { reader, calls } = fixture({
      files: [
        { filename: "src/main.mts", status: "added", additions: 2, patch: "untrusted input" },
        { filename: "src/view.tsx", additions: 2 },
        { filename: "ui/next.config.mjs", status: "modified", additions: 2 },
        { filename: "ui/App.vue", additions: 3 },
        { filename: "api/Dockerfile", additions: 3 },
        { filename: "web/Dockerfile", additions: 2 },
        { filename: "main.tf", status: "removed", additions: 1 },
        { filename: "angular.json", status: "deleted", additions: 3 },
        { filename: ".github/workflows/ci.yml", additions: 0 },
        { filename: "node_modules/lib/vite.config.ts", additions: 2 },
      ],
    });
    const result = await reader(URL, "coder");
    expect(result.ok && result.snapshot.commits).toEqual([
      {
        sha: SHA,
        languages: ["JavaScript", "TypeScript"],
        tools: ["Docker", "Next.js", "Vue.js"],
      },
    ]);
    expect(calls).toHaveLength(4);
  });
  it("accepts a tools-only pull request and rejects unrelated or removed files", async () => {
    const files = [{ filename: ".github/workflows/checks.yaml", additions: 2 }];
    expect(await fixture({ files }).reader(`${URL}/pull/29`, "coder")).toMatchObject({
      ok: true,
      snapshot: {
        attribution: "matched",
        commits: [{ sha: SHA, languages: [], tools: ["GitHub Actions"] }],
      },
    });
    const removed = fixture({
      files: [
        { filename: "docs/README.md", additions: 1 },
        { filename: "Dockerfile", additions: 0 },
      ],
    });
    expect(await removed.reader(`${URL}/pull/29`, "coder")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
  it("bounds multilingual commits before validating the snapshot", async () => {
    const extensions =
      "ts js py go rs java cs c cpp rb php swift kt scala sql sh dart css html ps1 gql";
    const files = extensions.split(" ").map((ext) => ({ filename: `main.${ext}`, additions: 1 }));
    const result = await fixture({ files }).reader(URL, "coder");
    expect(result.ok && result.snapshot.commits[0]?.languages).toHaveLength(20);
  });
  it("never turns another author or merged changes into personal language or tool evidence", async () => {
    for (const options of [{ author: "someone-else" }, { merge: true }]) {
      const { reader } = fixture({
        ...options,
        files: [{ filename: "next.config.ts", additions: 3 }],
      });
      expect(await reader(URL, "coder")).toMatchObject({
        ok: true,
        snapshot: { commits: [], attribution: "none" },
      });
    }
  });
  it("keeps forks stats-only and treats private/unavailable repositories as unreadable", async () => {
    const fork = fixture({ fork: true });
    expect(await fork.reader(URL, "coder")).toMatchObject({
      ok: true,
      snapshot: { commits: [], attribution: "fork" },
    });
    expect(fork.calls).toHaveLength(2);
    expect(await fixture({ missing: true }).reader(URL, "coder")).toEqual({
      ok: false,
      reason: "not_public",
    });
  });
  it("refuses redirected hosts and invalid identities without forwarding a credential", async () => {
    const redirected = fixture({ redirect: true });
    expect(await redirected.reader(URL, "coder")).toEqual({ ok: false, reason: "unavailable" });
    expect(redirected.calls).toHaveLength(1);
    const invalid = fixture();
    expect(await invalid.reader(URL, "bad/name")).toEqual({ ok: false, reason: "invalid" });
    expect(invalid.calls).toHaveLength(0);
  });
});

describe("GitHub reader limits and partial failure", () => {
  it("coalesces concurrent requests, expires cache and enforces an hourly public read budget", async () => {
    let now = 0;
    const { reader, calls } = fixture({ now: () => now });
    const results = await Promise.all([reader(URL, "coder"), reader(URL, "coder")]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(calls).toHaveLength(4);
    now = 300_001;
    await reader(URL, "coder");
    expect(calls).toHaveLength(8);
    for (let i = 0; i < 8; i++) await reader(`https://github.com/example/project${i}`, "coder");
    expect(calls).toHaveLength(40);
    expect(await reader("https://github.com/example/extra", "coder")).toEqual({
      ok: false,
      reason: "rate_limit",
    });
    expect(calls).toHaveLength(40);
    now += 3_600_001;
    expect(await reader("https://github.com/example/extra", "coder")).toMatchObject({ ok: true });
  });
  it("rejects oversized JSON and detail SHA mismatches, and exposes missing attribution without fabricating it", async () => {
    expect(await fixture({ oversized: true }).reader(URL, "coder")).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(await fixture({ mismatch: true }).reader(URL, "coder")).toMatchObject({
      ok: true,
      snapshot: { commits: [], attribution: "none" },
    });
    expect(await fixture({ attributionFailed: true }).reader(URL, "coder")).toMatchObject({
      ok: true,
      snapshot: { stars: 12, commits: [], attribution: "unavailable" },
    });
  });
});

it("uses both families and tolerates an absent record without ignoring resolver errors", async () => {
  const results = await resolveGitHubHost("api.github.com", async (_, family) => [
    { address: family === 4 ? "93.184.216.34" : "::1" },
  ]);
  expect(results).toEqual(["93.184.216.34", "::1"]);
  const resolve = (code: string) =>
    resolveGitHubHost("api.github.com", async (_, family) => {
      if (family === 6) throw Object.assign(new Error(), { code });
      return [{ address: "93.184.216.34" }];
    });
  expect(await resolve("ENOTFOUND")).toEqual(["93.184.216.34"]);
  await expect(resolve("EAI_AGAIN")).rejects.toThrow();
});
it("retries a transient error once and allows a fresh click immediately", async () => {
  const once = fixture({ failures: 1 });
  expect(await once.reader(URL, null)).toMatchObject({ ok: true });
  expect(once.calls).toHaveLength(3);
  const twice = fixture({ failures: 2 });
  expect(await twice.reader(URL, null)).toEqual({ ok: false, reason: "github_busy" });
  expect(twice.calls).toHaveLength(2);
  expect(await twice.reader(URL, null)).toMatchObject({ ok: true, cached: false });
});

it("checks the selected commit or pull request separately from the recent sync", async () => {
  const { reader, calls } = fixture();
  await reader(URL, "coder");
  calls.length = 0;
  expect(await reader(`${URL}/commit/${SHA}`, "coder")).toMatchObject({
    ok: true,
    cached: false,
    snapshot: { commits: [{ sha: SHA }] },
  });
  expect(calls.some((c) => c.includes("author="))).toBe(false);
  expect(await reader(`${URL}/pull/29`, "coder")).toMatchObject({
    ok: true,
    cached: false,
    snapshot: { commits: [{ sha: SHA }] },
  });
  expect(calls).toContain("/repos/example/project/pulls/29/commits?per_page=100");
  expect(await reader(`${URL}/commit/${SHA}`, "someone-else")).toMatchObject({ ok: false });
  expect(await reader(`${URL}/pull/29`, null)).toMatchObject({ ok: false });
});
