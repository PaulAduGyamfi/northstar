import { expect, it } from "vitest";
import { currentPage } from "./current-page.js";

it("selects one action from the tab without showing query strings or assuming authorship", () => {
  expect(currentPage("https://github.com/Org/App/tree/main?private=value")).toEqual({
    kind: "github",
    title: "Org/App",
    source: "GitHub · Public projects",
  });
  expect(currentPage("https://github.com/coder?tab=repositories").owner).toBe("coder");
  expect(currentPage("https://github.com/settings/profile").kind).toBe("none");
  expect(currentPage("https://www.udemy.com/course/test/learn/").kind).toBe("udemy");
  expect(currentPage("https://claude.ai/artifact/1").kind).toBe("project");
  expect(currentPage("https://github.com.example.com/org/app").kind).toBe("jobs");
  expect(currentPage("chrome://extensions").kind).toBe("none");
});

it("offers the profile check only on a LinkedIn profile's own page", () => {
  expect(currentPage("https://www.linkedin.com/in/alex-example/")).toEqual({
    kind: "profile-tab",
    source: "LinkedIn profile",
    title: "Check your profile",
  });
  expect(currentPage("https://www.linkedin.com/jobs/view/42/").kind).toBe("jobs");
});
