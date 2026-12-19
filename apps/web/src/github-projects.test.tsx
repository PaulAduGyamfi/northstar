import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GitHubProjects } from "../app/career-dna/github-projects";
import { type GitHubProject, GitHubProjectsBody, githubEvidenceLine } from "./github-projects";

const project: GitHubProject = {
  projectId: "11111111-1111-4111-8111-111111111111",
  snapshotId: "22222222-2222-4222-8222-222222222222",
  savedAt: "2026-12-15T10:00:00Z",
  repositoryUrl: "https://github.com/example/project",
  username: "coder",
  fork: false,
  stars: 12,
  forks: 3,
  pushedAt: null,
  languages: [{ name: "Python", bytes: 100 }],
  commits: [{ sha: "a".repeat(40), languages: ["TypeScript"] }],
  attribution: "matched",
};
describe("GitHub project sources", () => {
  it("separates attributed changes from repo stats and links exact evidence", () => {
    expect(githubEvidenceLine(project)).toContain("TypeScript");
    expect(githubEvidenceLine(project)).not.toContain("Python");
    const html = renderToStaticMarkup(<GitHubProjects projects={[project]} />);
    expect(html).toContain(`${project.repositoryUrl}/commit/${"a".repeat(40)}`);
    expect(html).toContain("not skill ratings");
    expect(html).toContain("Project language mix: Python");
    expect(html).toContain("12 stars");
  });
  it("shows stats-only and failed attribution explicitly without calling either skill proof", () => {
    expect(githubEvidenceLine({ ...project, attribution: "unavailable", commits: [] })).toContain(
      "could not check",
    );
    expect(
      githubEvidenceLine({ ...project, fork: true, attribution: "fork", commits: [] }),
    ).toContain("No skill evidence");
    expect(renderToStaticMarkup(<GitHubProjects projects={[]} />)).toContain(
      "No GitHub projects synced",
    );
  });
  it("refuses unsafe source URLs and fake commit paths from the API", () => {
    expect(GitHubProjectsBody.safeParse({ projects: [project] }).success).toBe(true);
    expect(
      GitHubProjectsBody.safeParse({
        projects: [{ ...project, repositoryUrl: "javascript:alert(1)" }],
      }).success,
    ).toBe(false);
    expect(
      GitHubProjectsBody.safeParse({
        projects: [{ ...project, commits: [{ sha: "../../settings", languages: [] }] }],
      }).success,
    ).toBe(false);
  });
});

it("lists tools at the exact commit even if no programming language was found", () => {
  const body = GitHubProjectsBody.parse({
    projects: [
      { ...project, commits: [{ sha: "a".repeat(40), languages: [], tools: ["Docker"] }] },
    ],
  });
  const html = renderToStaticMarkup(<GitHubProjects projects={body.projects} />);
  expect(html).toContain("Docker changes");
  expect(html).toContain("View change aaaaaaa</a> · Docker");
});
