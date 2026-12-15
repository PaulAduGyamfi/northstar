import { expect, it } from "vitest";
import { WorkSample } from "./work-sample.js";

const work = {
  kind: "case_study",
  title: "Clinic intake",
  contribution: "Redesigned the triage process",
  skills: ["Training"],
  url: null,
};

it("accepts link-free private work, portfolios and exact GitHub milestones", () => {
  expect(WorkSample.parse(work)).toEqual(work);
  expect(
    WorkSample.parse({ ...work, kind: "writing", url: "https://example.com/story" }).skills,
  ).toEqual(["Training"]);
  for (const [kind, path] of [
    ["pull", "pull/17"],
    ["commit", `commit/${"a".repeat(40)}`],
  ]) {
    const url = `https://github.com/example/project/${path}`;
    expect(WorkSample.parse({ ...work, kind, url }).url).toBe(url);
    for (const invalid of [
      null,
      "https://github.com/example/project",
      `${url}/files`,
      url.replace("github.com", "example.com"),
    ]) {
      expect(WorkSample.safeParse({ ...work, kind, url: invalid }).success).toBe(false);
    }
  }
});
it("refuses credentials, query strings, fragments, non-public schemes and blank contributions", () => {
  for (const url of [
    "javascript:alert(1)",
    "http://example.com",
    "https://localhost/x",
    "https://a:b@example.com/",
    "https://example.com/?token=x",
    "https://example.com/#secret",
  ]) {
    expect(WorkSample.safeParse({ ...work, url }).success).toBe(false);
  }
  expect(WorkSample.safeParse({ ...work, contribution: "  " }).success).toBe(false);
  expect(WorkSample.safeParse({ ...work, verified: true }).success).toBe(false);
});
