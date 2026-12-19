import { expect, it } from "vitest";
import { familyCoverage, skillsIn } from "./competencies.js";

it("matches terms across professions with word boundaries", () => {
  expect(skillsIn("JavaScript, not JavaScripted.\nPatient SAFETY and financial analysis.")).toEqual(
    ["Patient safety", "Financial analysis", "JavaScript"],
  );
});
it("keeps transferable skills and does not force an engineering rubric", () => {
  const proof = { skill: "Excel", tier: "coursework" as const, weight: 35, contentHash: "test" };
  const rows = familyCoverage("education", [proof]);
  expect(rows.find((r) => r.skill === "Excel")?.support).toEqual(proof);
  expect(rows.find((r) => r.skill === "Lesson planning")?.support).toBeNull();
  expect(rows.some((r) => r.skill === "Kubernetes")).toBe(false);
});
