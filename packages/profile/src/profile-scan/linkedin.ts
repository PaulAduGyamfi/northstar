import type { ProfileFinding } from "@northstar/domain";

// The LinkedIn check (NS-530 slice 3, PRF-002): plain code over what was read from the user's own
// LinkedIn, either their data export (`parseLinkedinProfile`) or, in slice 7, their own open
// profile tab after their click. It asks only whether each part is there: the headline and About
// text never leave this function, and nothing loads LinkedIn.

export type LinkedinCheckFacts = {
  headline: string;
  about: string;
  // How many skills the profile lists; null when the source can't tell (an export without
  // Skills.csv, or a profile tab showing only the top few).
  skillCount: number | null;
  // Whether a Featured section shows; null when the source can't tell (the export has none).
  hasFeatured: boolean | null;
};

// LinkedIn asks for at least five skills; fewer reads as a thin profile to a recruiter's search.
export const LINKEDIN_MIN_SKILLS = 5;

// Text with a letter or digit in it, so a headline of dashes or hidden marks reads as missing.
const said = (s: string): boolean => /[\p{L}\p{N}]/u.test(s);

// The findings for one LinkedIn profile.
export function auditLinkedin(facts: LinkedinCheckFacts): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  const add = (code: ProfileFinding["code"]) =>
    findings.push({ source: "linkedin", code, subject: null, profile: null });
  if (!said(facts.headline)) add("linkedin_no_headline");
  if (!said(facts.about)) add("linkedin_no_about");
  if (facts.hasFeatured === false) add("linkedin_no_featured");
  if (facts.skillCount !== null && facts.skillCount < LINKEDIN_MIN_SKILLS) {
    add("linkedin_few_skills");
  }
  return findings;
}
