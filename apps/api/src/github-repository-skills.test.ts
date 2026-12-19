import { FetchRefused } from "@northstar/sources";
import { expect, it } from "vitest";
import { createGitHubReader } from "./github-project-fetch.js";
import { GitHubReadFailure } from "./github-public.js";
import { repositorySkills } from "./github-repository-skills.js";

const sha = "b".repeat(40);
const repo = "/repos/example/project";
const blob = (text: string) => ({
  encoding: "base64",
  content: Buffer.from(text).toString("base64"),
});
const file = (path: string) => ({ path, sha, type: "blob" });
const meta = {
  default_branch: "main",
  description: "A PostgreSQL app without Redis",
  topics: ["react", "machine-learning", "untrusted-unknown"],
};

it("separates the project stack from authored code and keeps raw public content out of snapshots", async () => {
  const routes = new Map<string, unknown>([
    [
      "",
      {
        ...meta,
        private: false,
        fork: false,
        full_name: "example/project",
        stargazers_count: 4,
        forks_count: 0,
        pushed_at: null,
      },
    ],
    ["/languages", { TypeScript: 1024 }],
    ["/commits?author=coder&per_page=2", [{ sha, author: { login: "coder" } }]],
    [
      `/commits/${sha}?per_page=100`,
      {
        sha,
        author: { login: "coder" },
        parents: [],
        files: [
          {
            filename: "src/widget.tsx",
            additions: 2,
            patch: '+import {useMemo} from "react";\n-import "redis";',
          },
          { filename: "vendor/index.ts", additions: 1, patch: '+import "redis";' },
        ],
      },
    ],
    [
      "/git/trees/HEAD?recursive=1",
      {
        tree: [
          file("src/widget.tsx"),
          file("services/api/Dockerfile"),
          file("bin/survey.parquet"),
          file("web/package.json"),
          file("vendor/legacy.py"),
          { ...file("link.tf"), mode: "120000" },
          file("assets/unknown.odd"),
        ],
      },
    ],
    [
      `/git/blobs/${sha}`,
      blob('{"dependencies":{"react":"19","next":"16"},"description":"Redis"}'),
    ],
    [
      "/readme",
      blob(
        "Built using react and PostgreSQL.\n![Redis](screenshot.png)\n- [ ] Redis\n<!-- Redis -->\nMongoDB links open the employer's job posting.",
      ),
    ],
    [
      "/tags?per_page=30",
      [{ name: "kubernetes-v1.2" }, { name: "v8.0" }, { name: "untrusted-unknown" }],
    ],
  ]);
  const calls: string[] = [];
  const reader = createGitHubReader(
    {
      resolve: async () => [],
      fetch: async () => {
        throw Error("unexpected");
      },
    },
    Date.now,
    {
      request: async (path) => {
        calls.push(path);
        return routes.get(path.slice(repo.length));
      },
    },
  );
  const result = await reader("https://github.com/example/project", "coder");
  if (!result.ok) throw Error(result.reason);
  const saved = result.snapshot;
  expect(saved.commits).toEqual([{ sha, languages: ["TypeScript"], tools: ["React"] }]);
  expect(saved.scanIncomplete).toBeUndefined();
  expect(Object.fromEntries(saved.repositorySkills?.map((s) => [s.name, s.sources]) ?? [])).toEqual(
    {
      React: ["imports", "dependencies", "topics", "readme"],
      PostgreSQL: ["description", "readme"],
      "machine learning": ["topics"],
      Kubernetes: ["tags"],
      TypeScript: ["files", "languages"],
      Docker: ["files"],
      JSON: ["files"],
      Parquet: ["files"],
      "Next.js": ["dependencies"],
    },
  );
  expect(JSON.stringify(saved)).not.toMatch(
    /Redis|untrusted|widget|package.json|survey|useMemo|screenshot/,
  );
  expect(calls.every((p) => p.startsWith(repo))).toBe(true);
  expect(calls).toHaveLength(8);
  expect(await reader("https://github.com/example/project", "coder")).toMatchObject({
    ok: true,
    cached: true,
  });
  expect(calls).toHaveLength(8);
});

it("keeps metadata when optional reads fail, ignores unknown tag names and respects the time budget", async () => {
  for (const budget of [true, false]) {
    let count = 0;
    const result = await repositorySkills(
      meta,
      [],
      new Set(),
      async () => {
        count++;
        throw new GitHubReadFailure("rate_limit");
      },
      () => budget,
    );
    expect(result.scanIncomplete).toBe(true);
    expect(result.repositorySkills.map((s) => s.name)).toEqual([
      "machine learning",
      "PostgreSQL",
      "React",
    ]);
    expect(count).toBe(budget ? 3 : 0);
  }
});
it("falls back to bounded subtrees and reads manifests by object ID, never a supplied URL", async () => {
  const paths: string[] = [];
  const result = await repositorySkills(
    { default_branch: "main" },
    [],
    new Set(),
    async (path) => {
      paths.push(path);
      if (path === "/git/trees/HEAD?recursive=1") throw new FetchRefused("oversized", "too_large");
      if (path === "/git/trees/HEAD")
        return { tree: [{ type: "tree", path: "src", sha, url: "https://wrong.example" }] };
      if (path === `/git/trees/${sha}?recursive=1`)
        return { tree: [file("requirements.txt"), file("data.py")] };
      if (path === `/git/blobs/${sha}`) return blob("fastapi==1.0");
      if (path === "/readme") throw new GitHubReadFailure("not_public");
      return [];
    },
    () => true,
  );
  expect(result.repositorySkills.map((s) => s.name)).toEqual(["FastAPI", "Python"]);
  expect(result.scanIncomplete).toBeUndefined();
  expect(paths.join(" ")).not.toContain("wrong");
});
it("marks incomplete trees and caps manifest reads even if the tree contains many projects", async () => {
  let reads = 0;
  const web = "c".repeat(40);
  const result = await repositorySkills(
    { default_branch: "main" },
    [],
    new Set(),
    async (path) => {
      if (path.includes("/trees/"))
        return {
          truncated: true,
          tree: [
            ...Array.from({ length: 12 }, (_, i) => file(`project${i}/package.json`)),
            { ...file("apps/web/package.json"), sha: web },
          ],
        };
      if (path.includes("/blobs/")) {
        reads++;
        if (path.endsWith(web)) return blob('{"dependencies":{"react":"19"}}');
        return blob("{}");
      }
      if (path === "/readme") return blob("No Kubernetes");
      return [];
    },
    () => true,
  );
  expect(reads).toBe(3);
  expect(result.scanIncomplete).toBe(true);
  expect(result.repositorySkills).toEqual([
    { name: "JSON", sources: ["files"] },
    { name: "React", sources: ["dependencies"] },
  ]);
});
