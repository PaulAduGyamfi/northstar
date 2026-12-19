import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GitHubProjects } from "../app/career-dna/github-projects";
import { type GitHubProject, GitHubProjectsBody, githubEvidenceLine } from "./github-projects";
import { deadProxy } from "./test/dead-proxy";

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
    expect(html).toContain("Sync from the main project page");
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

const repositorySkills = [
  { name: "Docker", sources: ["files", "readme"] },
  { name: "Python", sources: ["languages"] },
  { name: "Rust", sources: ["description", "topics", "tags"] },
  { name: "React", sources: ["dependencies", "imports"] },
];

it("shows each project skill with its sources and keeps personal evidence separate", () => {
  const { projects } = GitHubProjectsBody.parse({
    projects: [{ ...project, repositorySkills, scanIncomplete: true }],
  });
  expect(projects.map(githubEvidenceLine)).toEqual([githubEvidenceLine(project)]);
  const html = renderToStaticMarkup(<GitHubProjects projects={projects} />);
  expect(html).toContain("4 skills across the project");
  expect(html).toContain("Partial scan");
  expect(html).toContain("<dt>Docker</dt><dd>Files · README</dd>");
  expect(html).toContain("<dt>Python</dt><dd>GitHub languages</dd>");
  expect(html).toContain("<dt>Rust</dt><dd>Description · Topics · Tags</dd>");
  expect(html).toContain("<dt>React</dt><dd>Dependencies · Code imports</dd>");
  expect(html).not.toContain("Show fewer skills");
});

it("shows project skills without a linked profile and distinguishes an empty scan from a legacy sync", () => {
  const unlinked = { ...project, username: null, commits: [], attribution: "none" };
  const show = (skills: unknown) =>
    renderToStaticMarkup(
      <GitHubProjects
        {...GitHubProjectsBody.parse({ projects: [{ ...unlinked, repositorySkills: skills }] })}
      />,
    );
  const html = show(repositorySkills.slice(0, 1));
  expect(html).toContain("1 skill across the project");
  expect(html).toContain("Choose your own GitHub profile");
  expect(html).not.toContain("View change");
  expect(html).not.toContain("Partial scan");
  expect(show([])).toContain("No skills found");
  expect(show([])).not.toContain("Sync from the main project page");
  expect(show(undefined)).not.toContain("No skills found");
});

it("suppresses code evidence and project skills on a fork", () => {
  const { projects } = GitHubProjectsBody.parse({
    projects: [{ ...project, fork: true, repositorySkills }],
  });
  const html = renderToStaticMarkup(<GitHubProjects projects={projects} />);
  expect(html).toContain("No skill evidence");
  expect(html).not.toContain("View change");
  expect(html).not.toContain("Docker");
  expect(html).not.toContain("Sync from the main project page");
});

it("bounds project skills and accepts only known sources", () => {
  for (const invalid of [
    [{ name: "Docker", sources: [] }],
    [{ name: "Docker", sources: ["other"] }],
    [{ name: "x".repeat(81), sources: ["files"] }],
    Array(81).fill(repositorySkills[0]),
  ])
    expect(
      GitHubProjectsBody.safeParse({ projects: [{ ...project, repositorySkills: invalid }] })
        .success,
    ).toBe(false);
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

it("expands a full project by keyboard and wraps long skills on a narrow screen", async () => {
  const root = resolve(import.meta.dirname, "..");
  const skills = Array.from({ length: 80 }, (_, i) => ({
    name: String(i).padStart(80, "X"),
    sources: ["files", "description", "dependencies", "imports"],
  }));
  const body = GitHubProjectsBody.parse({ projects: [{ ...project, repositorySkills: skills }] });
  const bundle = await build({
    stdin: {
      contents: `
      import { createRoot } from "react-dom/client";
      import { GitHubProjects } from "./app/career-dna/github-projects";
      import styles from "./app/career-dna/career-dna.module.css";
      createRoot(document.querySelector("main")).render(
        <div className={styles.page}><section className={styles.panel}>
          <GitHubProjects projects={${JSON.stringify(body.projects)}}/>
        </section></div>);
    `,
      loader: "tsx",
      resolveDir: root,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 900 } });
    page.setDefaultTimeout(4500);
    await page.setContent(
      '<!doctype html><html data-theme="light"><body><main class="page"></main></body></html>',
    );
    const css = readFileSync(resolve(root, "app/globals.css"), "utf8");
    await page.addStyleTag({
      content: `${css}\n${bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text}`,
    });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
    });
    const summary = page.locator("summary").filter({ hasText: "Show 76 more skills" });
    await summary.focus();
    expect(await page.locator("dt:visible").count()).toBe(4);
    await page.keyboard.press("Enter");
    await page.getByText("Show fewer skills").waitFor();
    expect(await page.locator("dt:visible").count()).toBe(80);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.keyboard.press("Space");
    expect(await page.locator("dt:visible").count()).toBe(4);
  } finally {
    await browser.close();
  }
}, 30000);
