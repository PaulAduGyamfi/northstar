import { describe, expect, it } from "vitest";
import {
  CareerDnaGrowthBody,
  GROW_EMPTY_LINE,
  growthSummaryLine,
  hasGrowthData,
} from "./career-dna-growth";

const EMPTY = {
  skills: [],
  pendingSkillsCount: 0,
  courses: [],
  projects: [],
  milestones: [],
  tracksActive: 0,
  tracksDone: 0,
};

describe("Career DNA growth helpers", () => {
  it("keeps the growth plan link for skills waiting to be added, even before the first addition", () => {
    const pending = { ...EMPTY, pendingSkillsCount: 1 };
    expect(hasGrowthData(pending)).toBe(true);
    expect(growthSummaryLine(pending)).toBe("1 skill ready to add.");
  });

  it("detects empty vs populated Grow progress and summarizes it in plain words", () => {
    expect(hasGrowthData(EMPTY)).toBe(false);
    expect(growthSummaryLine(EMPTY)).toBe(GROW_EMPTY_LINE);

    const populated = CareerDnaGrowthBody.parse({
      skills: [
        {
          id: "s1",
          name: "AWS IAM",
          courseTitle: "AWS Solutions Architect",
          sectionTitle: "IAM",
          addedAt: "2026-12-14T10:00:00Z",
        },
      ],
      pendingSkillsCount: 2,
      courses: [
        {
          id: "c1",
          title: "AWS Solutions Architect",
          percent: 60,
          completedSections: 3,
          totalSections: 5,
        },
      ],
      projects: [{ id: "p1", title: "Terraform Lab", status: "done", percent: 100 }],
      milestones: [{ trackName: "AWS SAA", title: "Finish IAM labs", doneOn: "2026-12-12" }],
      tracksActive: 1,
      tracksDone: 1,
    });

    expect(hasGrowthData(populated)).toBe(true);
    expect(growthSummaryLine(populated)).toBe(
      "1 skill gained · 1 course · 1 project · 1 milestone done.",
    );
  });
});
