import { expect, it } from "vitest";
import { tierFor } from "./index.js";
import { courseProgress, providers } from "./modules.js";

it.each(providers.options)("counts completed modules on %s only", (provider) => {
  const data = {
    provider,
    courseId: "course",
    title: "Salesforce",
    completedModules: ["Patient safety", "Patient safety"],
    completed: false,
  };
  const result = courseProgress(data);
  expect(result.skills).toEqual(["Patient safety"]);
  expect(result.metadata.modules).toEqual(["Patient safety"]);
  expect(tierFor(result, "active_tab")).toBe("learning");
  expect(tierFor(courseProgress({ ...data, completed: true }), "active_tab")).toBe("coursework");
  expect(() => courseProgress({ ...data, courseId: "x?token=hidden" })).toThrow();
  expect(() => courseProgress({ ...data, completedModules: [] })).toThrow();
});
