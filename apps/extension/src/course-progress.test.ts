import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { courseTarget, readModules } from "./course-progress.js";
import { currentPage } from "./current-page.js";

it.each([
  ["www.coursera.org/learn/sql/home", "coursera"],
  ["learning.edx.org/course/course-v1:Example+DATA+2025/home", "edx"],
  ["app.datacamp.com/learn/courses/analytics", "datacamp"],
  ["campus.datacamp.com/courses/analytics/one", "datacamp"],
  ["www.linkedin.com/learning/lesson-planning/chapter", "linkedin_learning"],
  ["app.pluralsight.com/library/courses/intro", "pluralsight"],
  ["trailhead.salesforce.com/content/learn/modules/health", "trailhead"],
])("offers a manual course action at %s", (page, provider) => {
  const raw = "https://" + page + "?private=value#token";
  expect(currentPage(raw).kind).toBe("course");
  expect(courseTarget(raw)?.provider).toBe(provider);
  expect(JSON.stringify(courseTarget(raw))).not.toMatch(/private|token/);
});
it("rejects other origins, credentials, ports and unrelated paths", () => {
  for (const s of [
    "http://www.coursera.org/learn/sql",
    "https://www.coursera.org.example.com/learn/sql",
    Object.assign(new URL("https://www.coursera.org/learn/test"), { username: "example" }).href,
    "https://www.coursera.org:8443/learn/sql",
    "https://www.linkedin.com/jobs/view/1",
    "https://www.linkedin.com/learning/paths/one",
    "https://app.datacamp.com/profile/one",
  ])
    expect(courseTarget(s)).toBeNull();
});
it("leaves no background course reader or message handler", () => {
  const source = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
  expect(
    source("udemy-content.ts")
      .replace(/^\/\/.*$/gm, "")
      .trim(),
  ).toBe("");
  expect(source("background.ts")).not.toMatch(/udemy|readModules|course-sync/i);
  expect(String(readModules)).not.toMatch(/chrome\.|location.href|localStorage|cookie/);
});

import { chromium } from "playwright-core";
import { deadProxy } from "./test/dead-proxy.js";

it("reads only visible finished lessons on the selected outline", async () => {
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(`<main><h1>Example</h1>
 <li data-completed="true"><a>Private notice</a></li>
 <ul data-course-outline>
 <li><h3>SQL <span hidden>private</span></h3><i aria-label="Completed">✓</i></li>
 <li><h3>Other</h3><i aria-label="Not completed"></i></li>
 <li><h3>Draft</h3><i hidden aria-label="Completed"></i></li>
 <li data-completed="true"><a>https://example.com/private</a></li>
 </ul><div hidden data-course-completed="true"></div></main>`);
    const target = courseTarget("https://www.coursera.org/learn/sql");
    if (!target) throw Error();
    expect(await page.evaluate(readModules, target)).toBeNull();
    target.page = await page.evaluate(() => location.origin + location.pathname);
    expect(await page.evaluate(readModules, target)).toEqual({
      provider: "coursera",
      courseId: "sql",
      title: "Example",
      completedModules: ["SQL"],
      completed: false,
    });
  } finally {
    await browser.close();
  }
});
