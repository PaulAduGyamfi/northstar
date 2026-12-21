import { profileLabel } from "./profile-label.js";
import type { FactualField } from "./question-canon.js";
import { isNegatedQuestion } from "./question-match.js";
import { isDisguisedLabel } from "./question-reuse.js";

// A common answer may change multiple applications. Only these unqualified, whole phrases
// are safe to group. Keep the broader one-job matcher out of this decision.
const COMMON = new Map<string, FactualField>();
function phrases(field: FactualField, ...labels: string[]) {
  for (const label of labels) COMMON.set(label, field);
}
phrases(
  "current_location",
  "current location",
  "your location",
  "your current location",
  "where are you currently located",
  "where are you based",
);
phrases(
  "linkedin_url",
  "linkedin",
  "linkedin url",
  "linkedin profile",
  "linkedin profile url",
  "linkedin profile link",
  "linkedin profile (url)",
  "link to your linkedin",
);
phrases(
  "portfolio_url",
  "portfolio",
  "portfolio link",
  "portfolio url",
  "portfolio website",
  "website url",
  "website/portfolio",
  "website/portfolio url",
  "personal website",
  "personal website url",
  "portfolio or personal website",
);
phrases(
  "work_arrangement",
  "do you prefer remote, hybrid or on-site work",
  "do you prefer remote, hybrid, or on-site work",
  "preferred work arrangement",
  "work arrangement preference",
);
phrases(
  "willing_to_relocate",
  "are you willing to relocate",
  "would you be willing to relocate",
  "are you open to relocation",
  "are you open to relocating",
  "would you be open to relocating",
);
phrases(
  "earliest_start_date",
  "earliest start date",
  "earliest available start date",
  "available start date",
  "first available start date",
  "when can you start",
  "when would you be available to start",
);
phrases(
  "notice_period",
  "notice period",
  "how much notice do you need to give your current employer",
);

// Ask about exactly one skill. A list or threshold is a different question.
const SKILL =
  /^how many years of experience do you have (?:with|in|using) ([a-z][a-z0-9.-]*(?:\+\+|#)?)$/i;
export function reusableFact(label: string): { field: FactualField; qualifier: string } | null {
  if (label.length > 300 || isDisguisedLabel(label) || isNegatedQuestion(label)) return null;
  const field = COMMON.get(profileLabel(label));
  if (field) return { field, qualifier: "" };
  const skill = SKILL.exec(
    label
      .trim()
      .replace(/\s+/g, " ")
      .replace(/\s*\??\s*\*?$/, ""),
  )?.[1];
  if (!skill || skill.length > 100 || /^(?:it|this|that|us|them|me|you|work)$/i.test(skill))
    return null;
  return { field: "years_of_experience", qualifier: skill };
}
