import { expect, it } from "vitest";
import { learningMatches } from "./learning-matches";

it("matches a whole skill once without claiming job experience", () => {
  const job = {
    id: "one",
    title: "Teacher",
    company: "Example",
    missing: [" Lesson planning ", "lesson planning", "JavaScript"],
  };
  const skill = { skill: "Lesson planning", tier: "coursework" };
  expect(learningMatches([job], [skill, { skill: "Java", tier: "learning" }])).toEqual([
    { ...job, skills: [skill] },
  ]);
});
