import { academicSkillsRoute, courseSectionSkillsRoute } from "@northstar/profile";
import { defineEval } from "../types.js";
import {
  gradeUdemySectionSkills,
  UdemySectionSkillsCase,
  UdemySectionSkillsExpected,
} from "./udemy-section-skills.js";

const contract = {
  inputSchema: UdemySectionSkillsCase,
  expectedSchema: UdemySectionSkillsExpected,
  grader: gradeUdemySectionSkills,
};
export const academicSkillsEval = defineEval({ ...contract, route: academicSkillsRoute() });
export const courseSectionSkillsEval = defineEval({
  ...contract,
  route: courseSectionSkillsRoute(),
});
