import { describe, expect, it } from "vitest";
import { gradeUdemySectionSkills } from "./sets/udemy-section-skills.js";

const expected = { required: ["Git"], allowed: ["Merge Conflicts"] };

describe("gradeUdemySectionSkills", () => {
  it("passes an answer with every required skill and only allowed others, in any casing", () => {
    expect(gradeUdemySectionSkills({ skills: ["git", "Merge Conflicts"] }, expected)).toBe(true);
  });

  it("fails an answer missing a required skill", () => {
    expect(gradeUdemySectionSkills({ skills: ["Merge Conflicts"] }, expected)).toBe(false);
  });

  it("fails an answer adding a skill the section doesn't teach", () => {
    expect(gradeUdemySectionSkills({ skills: ["Git", "Kubernetes"] }, expected)).toBe(false);
  });

  it("passes only an empty answer for a section with no skills", () => {
    const none = { required: [], allowed: [] };
    expect(gradeUdemySectionSkills({ skills: [] }, none)).toBe(true);
    expect(gradeUdemySectionSkills({ skills: ["Terraform"] }, none)).toBe(false);
  });
});
