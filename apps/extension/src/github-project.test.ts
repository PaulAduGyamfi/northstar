import { describe, expect, it } from "vitest";
import { mergeAiProjectFrames } from "./ai-project.js";
import { githubProjectRequest, githubProjectResult } from "./github-project.js";

const settings = { apiOrigin: "http://127.0.0.1:8787", token: "k".repeat(32) };
const response = {
  synced: true,
  projectId: "11111111-1111-4111-8111-111111111111",
  attribution: "matched",
  commits: 1,
  languages: ["TypeScript"],
  cached: false,
  careerDnaLater: false,
};
describe("explicit public GitHub sync", () => {
  it("does not assume a repository owner is the user on first sync", () => {
    const request = githubProjectRequest(settings, "https://github.com/group/project/issues/4");
    expect(JSON.parse(String(request?.init.body))).toEqual({
      repositoryUrl: "https://github.com/group/project",
    });
  });
  it("sends only canonical repo URL and entered username to the local API", () => {
    const request = githubProjectRequest(
      settings,
      "https://github.com/Example/Project/tree/main?secret=no#readme",
      " coder ",
    );
    expect(request?.url).toBe("http://127.0.0.1:8787/growth/github-sync");
    expect(JSON.parse(String(request?.init.body))).toEqual({
      repositoryUrl: "https://github.com/example/project",
      username: "coder",
    });
    expect(new Headers(request?.init.headers).get("authorization")).toBe(
      `Bearer ${settings.token}`,
    );
    const withCredentials = new URL("https://github.com/a/b");
    withCredentials.username = "test-user";
    expect(githubProjectRequest(settings, withCredentials.href, "coder")).toBeNull();
    for (const url of [
      "http://github.com/a/b",
      "https://github.com.evil.test/a/b",
      "https://github.com:444/a/b",
      "https://github.com/settings",
    ])
      expect(githubProjectRequest(settings, url, "coder")).toBeNull();
    expect(githubProjectRequest(settings, "https://github.com/a/b", "coder/evil")).toBeNull();
  });
  it("only confirms a well-formed save, distinguishing stats-only and failed attribution", () => {
    expect(githubProjectResult(200, response)).toContain("Saved code-change evidence");
    expect(
      githubProjectResult(200, {
        ...response,
        attribution: "unavailable",
        commits: 0,
        languages: [],
      }),
    ).toContain("could not be checked");
    expect(
      githubProjectResult(200, { ...response, attribution: "fork", commits: 0, languages: [] }),
    ).toContain("Forks do not add skill");
    for (const body of [
      { synced: true },
      { ...response, projectId: "bad" },
      { ...response, commits: 99 },
      { ...response, languages: [{}] },
    ])
      expect(githubProjectResult(200, body)).toContain("Could not confirm");
    expect(githubProjectResult(200, { ...response, careerDnaLater: true })).toContain(
      "report has not updated",
    );
    expect(githubProjectResult(0, null)).toContain("may have saved");
    expect(githubProjectResult(404, null)).toContain("not public");
    expect(githubProjectResult(429, null)).toContain("read limit");
    expect(githubProjectResult(409, null)).toContain("removed");
  });
  it("never mistakes GitHub language shares or README tasks for project completion", () => {
    expect(
      mergeAiProjectFrames("https://github.com/example/project", [
        { isTop: true, title: "Project", percent: 99, completedItems: 1, totalItems: 2 },
      ]),
    ).toMatchObject({ percent: null, completedItems: null, totalItems: null });
  });
});

it("separates GitHub connection and local storage failures using fixed messages", () => {
  expect(githubProjectResult(503, { error: "github_network" })).toContain("reach GitHub");
  expect(githubProjectResult(503, { error: "project_save" })).toContain("GitHub replied");
  expect(githubProjectResult(503, { error: "private detail" })).not.toContain("private detail");
});

it.each([
  ["project_schema", "missing a database update"],
  ["project_column", "missing a project field"],
  ["project_function", "can’t run a step needed for project sync"],
  ["project_access", "permissions"],
  ["project_disk", "disk space"],
  ["project_busy", "Wait a few seconds"],
  ["project_constraint", "Grow"],
  ["project_save", "Check Career DNA"],
])("gives a next step for %s without showing database details", (error, expected) => {
  const text = githubProjectResult(503, { error, detail: "private details" });
  expect(text).toContain(expected);
  if (["project_schema", "project_column", "project_function"].includes(error)) {
    expect(text).toContain("Start the latest version of Northstar");
    expect(text).toContain("Northstar address in Options");
  }
  expect(text).not.toContain("private details");
});

it("only forwards a canonical milestone path and drops tracking data", () => {
  for (const ref of ["pull/82", `commit/${"a".repeat(40)}`]) {
    const url = `https://github.com/org/project/${ref}`;
    expect(
      JSON.parse(
        String(githubProjectRequest(settings, `${url}?token=ignored#anchor`, "coder")?.init.body),
      ),
    ).toEqual({ repositoryUrl: url, username: "coder" });
  }
});

it("confirms tools-only activity and rejects invalid tool evidence", () => {
  expect(githubProjectResult(200, { ...response, languages: [], tools: ["Docker"] })).toContain(
    "Saved code-change evidence",
  );
  expect(githubProjectResult(200, { ...response, languages: [], tools: [{}] })).toContain(
    "Could not confirm",
  );
});

it("shows the number of project skills separately from personal attribution", () => {
  const summary = { ...response, repositorySkillCount: 6, statsOnly: true, attribution: "none" };
  expect(githubProjectResult(200, summary)).toContain("6 project skills");
  expect(githubProjectResult(200, summary)).toContain("choose your GitHub profile");
  expect(githubProjectResult(200, { ...summary, repositorySkillCount: "untrusted" })).toContain(
    "Could not confirm",
  );
});
