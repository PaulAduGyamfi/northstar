import { z } from "zod";

// The resume an application request sends, as the Queue words it (NS-318 slice 1b, APR-002):
// what the API's GET /approvals/resume answers, and the plain lines shown under the PDF.

export const ResumeBody = z.object({
  pdfBase64: z.string().nullable(),
  changes: z
    .object({
      linesUsed: z.number().int().nonnegative(),
      linesInResume: z.number().int().nonnegative(),
      addedSkills: z.array(z.string()),
      projects: z.boolean(),
    })
    .nullable(),
  notClaimed: z.array(z.string()),
});
export type ResumeBody = z.infer<typeof ResumeBody>;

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
export function pdfBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return raw.startsWith("%PDF-") ? bytes : null;
  } catch {
    return null;
  }
}
