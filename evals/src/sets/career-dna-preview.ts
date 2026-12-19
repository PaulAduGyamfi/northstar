import { careerDnaPreviewRoute } from "@northstar/profile";
import { z } from "zod";
import { defineEval } from "../types.js";
import { gradeProfileExtract, ProfileExpected } from "./profile-extract.js";

// Eval set for the public preview's extraction route (NS-540, ADR-0086). Same output and grader
// as profile-extract (the deterministic provenance check plus each case's expectations), on
// synthetic resumes of realistic length, so its recorded run is also the measured cost per
// report and the rate of cut-off answers ADR-0086 asks for before the switch is turned on.
export const careerDnaPreviewEval = defineEval({
  route: careerDnaPreviewRoute(),
  inputSchema: z.object({ text: z.string().min(1) }),
  expectedSchema: ProfileExpected,
  grader: gradeProfileExtract,
});
