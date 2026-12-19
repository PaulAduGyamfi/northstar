import { z } from "zod";
import { skillsIn } from "./competencies.js";
import { type Proposal, proposal } from "./index.js";

const field = z.string().trim().min(1).max(180);
export const courseEntry = z.strictObject({
  institution: field,
  program: field.optional(),
  code: field.optional(),
  term: field.optional(),
  title: field,
  project: field.optional(),
});
export type CourseEntry = z.infer<typeof courseEntry>;
export function academicItem(input: CourseEntry, id: string): Proposal {
  const { title, ...metadata } = courseEntry.parse(input);
  const p = proposal.parse({
    sourceKind: metadata.project ? "capstone" : "college",
    externalId: id,
    title,
    issuer: metadata.institution,
    metadata,
    skills: skillsIn([title, metadata.project].filter(Boolean).join(" ")),
  });
  return p;
}

// A transcript or syllabus can propose editable titles, never grades or completion.
// Only explicit academic lines are kept. Discard identifiers before extracting titles.
export function academicLines(text: string): Pick<CourseEntry, "title" | "code" | "project">[] {
  if (text.length > 300000) return [];
  const out = new Map<string, Pick<CourseEntry, "title" | "code" | "project">>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/[ \t]+/g, " ");
    if (
      line.length > 220 ||
      /\b(?:student|sid|id|gpa|grade point|birth|transcript|withdrawn|incomplete|failed|in progress|ssn|credits earned|address|email|identifier|matriculation|student number|\d{6,})\b|@/i.test(
        line,
      )
    )
      continue;
    const match =
      /^(?:([A-Z]{2,8}[- ]?\d{2,4}[A-Z]?)\s*[:–-]?\s+|((?:course|class)(?: title)?|capstone|thesis|project)\s*:\s*)(.+)$/i.exec(
        line,
      );
    if (!match?.[3] || /\s(?:F|W|I|IP|WF|INC|U|NP)$/.test(line)) continue;
    const title = match[3]
      .replace(
        /\s+(?:[A-D][+-]?|P|S|CR|Pass|Completed|\d{1,2}(?:\.\d{1,3})?)(?:\s+(?:[A-D][+-]?|P|S|CR|Pass|Completed|\d{1,2}(?:\.\d{1,3})?))*$/i,
        "",
      )
      .trim();
    if (
      /\s(?:F|W|I|IP|WF|INC|U|NP)$/i.test(title) ||
      title.length < 3 ||
      title.length > 140 ||
      !/\p{L}/u.test(title) ||
      /[=<>]|:\/\/|\d+\.\d+/.test(title)
    )
      continue;
    const project = /^(capstone|thesis|project)$/i.test(match[2] ?? "");
    out.set((match[1] ?? "") + title, {
      title,
      ...(match[1] ? { code: match[1] } : {}),
      ...(project ? { project: title } : {}),
    });
    if (out.size >= 40) break;
  }
  return [...out.values()];
}
