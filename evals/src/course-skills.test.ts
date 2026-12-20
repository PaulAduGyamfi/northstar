import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createLlmGateway, createReplayClient } from "@northstar/llm";
import { academicSkillsRoute, courseSectionSkillsRoute } from "@northstar/profile";
import { expect, it } from "vitest";
import { registry } from "./routes.js";
import {
  gradeUdemySectionSkills,
  UdemySectionSkillsCase,
  UdemySectionSkillsExpected,
} from "./sets/udemy-section-skills.js";
import { defineEval } from "./types.js";

it.each([academicSkillsRoute(), courseSectionSkillsRoute()])(
  "matches every passing Opus case on $name",
  async (route) => {
    const dir = join(import.meta.dirname, "..", route.name);
    const cases = readFileSync(join(dir, "cases.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((row) => JSON.parse(row));
    const baseline = defineEval({
      route: { ...route, tier: "top" },
      inputSchema: UdemySectionSkillsCase,
      expectedSchema: UdemySectionSkillsExpected,
      grader: gradeUdemySectionSkills,
    });
    const replay = (folder: string) =>
      createLlmGateway({ client: createReplayClient(join(dir, folder)), now: Date.now });
    const before = await baseline.run(replay("opus"), cases);
    const after = await registry[route.name]?.run(replay("fixtures"), cases);
    expect(before.passed).toEqual(6);
    expect(after?.cases.map((c) => c.passed)).toEqual(before.cases.map((c) => c.passed));
    expect(
      route.render({ courseTitle: "Private university", sectionTitle: "Excel", lectureTitles: [] })
        .volatile,
    ).not.toContain("Private university");
  },
);
