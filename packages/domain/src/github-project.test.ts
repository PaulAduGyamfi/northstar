import { describe, expect, it } from "vitest";
import { changedLanguage, GitHubUsername, githubRepository } from "./github-project.js";

describe("public GitHub project identity", () => {
  it("normalizes active repository subpages and drops queries without accepting other hosts", () => {
    expect(
      githubRepository("https://github.com/Example/Project/tree/main?token=discard#readme"),
    ).toEqual({ owner: "example", repo: "project", url: "https://github.com/example/project" });
    // Build synthetic URL authority fields directly; no real address or credential fixture.
    const withCredentials = new URL("https://github.com/a/b");
    withCredentials.username = "test-user";
    withCredentials.password = "test-password";
    expect(githubRepository(withCredentials.href)).toBeNull();
    for (const value of [
      "http://github.com/a/b",
      "https://github.com.evil.example/a/b",
      "https://github.com/a",
      "https://github.com:444/a/b",
    ])
      expect(githubRepository(value)).toBeNull();
  });
  it("maps only changed source files, not language shares or generated dependencies", () => {
    expect(changedLanguage("src/main.ts", 3)).toBe("TypeScript");
    for (const path of [
      "node_modules/x/index.ts",
      "vendor/a.go",
      "dist/app.js",
      "src/a.pb.go",
      "web/app.min.js",
      "README.md",
    ])
      expect(changedLanguage(path, 3)).toBeNull();
    expect(changedLanguage("src/main.py", 0)).toBeNull();
    expect(GitHubUsername.safeParse("bad/name").success).toBe(false);
  });
});
