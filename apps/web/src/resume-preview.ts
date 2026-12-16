import { z } from "zod";

// The resume an application request sends, as the Queue words it (NS-318 slice 1b, APR-002):
// what the API's GET /approvals/resume answers, and the plain lines shown under the PDF.

export const ResumeBody = z.object({
  jobId: z.uuid().optional(),
  pdfBase64: z.string().nullable(),
  format: z.literal("docx").optional(),
  layout: z.enum(["original", "edited"]).optional(),
  changes: z
    .object({
      linesUsed: z.number().int().nonnegative(),
      linesInResume: z.number().int().nonnegative(),
      addedSkills: z.array(z.string()),
      projects: z.boolean(),
    })
    .nullable(),
  notClaimed: z.array(z.string()),
  // NS-413: each line with the lines of Paul's resume it came from, and the checks it passed.
  sections: z.array(
    z.object({
      kind: z.enum(["summary", "role", "work"]),
      title: z.string().nullable(),
      employer: z.string().nullable(),
      lines: z.array(z.object({ text: z.string(), from: z.array(z.string()) })),
    }),
  ),
  checks: z.object({
    onePage: z.boolean().nullable(),
    fromYourResume: z.boolean(),
    factsUnchanged: z.boolean(),
    // Claude reworded the lines and every check passed again (NS-187).
    reworded: z.boolean(),
  }),
});
export type ResumeBody = z.infer<typeof ResumeBody>;
export type ResumeSection = ResumeBody["sections"][number];

// One badge for each check the resume passed (NS-413), in a fixed order. A check that didn't
// pass, or couldn't be made, gets no badge: never a claim Northstar can't back.
export function checkBadges(checks: ResumeBody["checks"]): string[] {
  const out: string[] = [];
  if (checks.onePage === true) out.push("Fits on one page");
  // A reworded resume's words are Claude's, checked against his lines: never claim they are his own.
  if (checks.fromYourResume) {
    out.push(
      checks.reworded
        ? "Every line is built from your resume's lines"
        : "Every line comes from your resume",
    );
  }
  if (checks.factsUnchanged) out.push("Employers, titles and dates as on your resume");
  // Code checks the facts, numbers and key words of each reworded line, not what it means
  // (NS-424): the badge says so, so Paul still reads it.
  if (checks.reworded && checks.fromYourResume) {
    out.push("Reworded by Claude: facts and numbers checked, so read its meaning yourself");
  }
  return out;
}

// A section's heading: the role as on Paul's resume, or what the section is.
export function sectionHeading(section: ResumeSection): string {
  if (section.kind === "summary") return "Summary";
  if (section.kind === "work") return section.title ?? "Your projects";
  if (section.title !== null && section.employer !== null) {
    return `${section.title} at ${section.employer}`;
  }
  return "A past job";
}

// Where one line came from, in words. A projects line is his own line from his work list.
export function sourceWords(
  kind: ResumeSection["kind"],
  from: string[],
): { lead: string; lines: string[] } {
  if (from.length === 0) {
    return { lead: "Northstar can't find the line this came from.", lines: [] };
  }
  if (kind === "work") return { lead: "From your list of work since your last job.", lines: [] };
  return {
    lead: from.length === 1 ? "From your resume:" : "From these lines of your resume:",
    lines: from,
  };
}

const lines = (n: number) => `${n} line${n === 1 ? "" : "s"}`;

// "What changed from your resume", one sentence per change, in a fixed order.
export function changeLines(changes: ResumeBody["changes"]): string[] {
  if (changes === null) return ["Northstar can't say what changed for this one."];
  const out: string[] = [];
  const { linesUsed: used, linesInResume: total } = changes;
  // Only when the counts make a true sentence: a version can cite lines a newer import lacks, so
  // "used" past "total" says nothing rather than "all".
  if (total > 0 && used < total) {
    out.push(
      `Uses ${used} of your ${lines(total)}: the ones that fit this job best. The rest are left out to keep it to one page.`,
    );
  } else if (total > 0 && used === total) {
    out.push(
      total === 1 ? "Uses your resume's one line." : `Uses all ${total} lines of your resume.`,
    );
  }
  if (changes.addedSkills.length > 0) {
    out.push(`Adds skills your experience shows: ${changes.addedSkills.join(", ")}.`);
  }
  if (changes.projects) out.push("Adds your projects since your last job.");
  if (out.length === 0) out.push("Nothing changed from your resume.");
  return out;
}

// The job's requirements the resume doesn't claim, or one line saying there are none.
export function notClaimedLead(notClaimed: string[]): string {
  return notClaimed.length === 0
    ? "Your resume backs up every requirement Northstar found in the job."
    : "The job asks for these, and your resume doesn't claim them. Northstar never adds what you haven't done:";
}

// The PDF's bytes from the API's base64, for a blob: URL (never a data: URL, storage or the page
// URL). Null when it doesn't decode or isn't a PDF (its first bytes aren't "%PDF-").
export const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export function pdfBytes(base64: string, docx = false): Uint8Array<ArrayBuffer> | null {
  try {
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return raw.startsWith(docx ? "PK\x03\x04" : "%PDF-") ? bytes : null;
  } catch {
    return null;
  }
}
