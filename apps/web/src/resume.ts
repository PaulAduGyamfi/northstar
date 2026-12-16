import { z } from "zod";

// "Add your resume" (NS-299): the words the Settings page shows and its checks before sending.
// Plain code, so tests need no browser. The API (`POST /profile/resume`) checks everything again:
// these checks only save a person from waiting on a file that can't be taken.

// What the file picker offers, and the size the API takes.
export const RESUME_ACCEPT = ".pdf,.docx,.txt,.md";
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const READING = "Reading your resume…";

// Only fixed categories and counts cross the boundary, never the text that failed a check.
const Section = z.enum(["role", "education", "atom", "skill", "certification", "link"]);
const Mismatch = z.object({
  outcome: z.literal("not_matched"),
  reason: Section.or(z.enum(["refused", "truncated", "invalid_output"])).optional(),
  itemNumber: z.number().int().positive().optional(),
});

export const ResumeResult = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("added"),
    jobs: z.number().int().nonnegative(),
    lines: z.number().int().nonnegative(),
    skippedDetails: z.number().int().positive().optional(),
    skippedLinks: z.number().int().positive().optional(),
    // The Career DNA report couldn't be rebuilt now (NS-306); the resume was still added.
    careerDnaLater: z.literal(true).optional(),
  }),
  z.object({ outcome: z.literal("unchanged"), careerDnaLater: z.literal(true).optional() }),
  z.object({ outcome: z.literal("unreadable") }),
  Mismatch,
]);
export type ResumeResult = z.infer<typeof ResumeResult>;

// Said after "Added: …" when the Career DNA report couldn't be rebuilt now (NS-306).
export const CAREER_DNA_LATER = "Your Career DNA will update the next time you add your resume.";
const TYPE_FIX = "Northstar reads PDF, Word (.docx) and plain text files. Try saving it as a PDF.";
const SIZE_FIX = "That file is bigger than 5 MB. Try saving it as a PDF without pictures.";
const UNREADABLE =
  "Northstar couldn’t read any text. Try an unlocked file where you can copy the text. For a scan, save a searchable copy first.";
const PAUSED = "Northstar is paused; try again later.";
// The same words as the setup checklist's Claude key step: `pnpm start` asks for the key.
export const NO_KEY =
  "Northstar needs your Claude key to read your resume. Stop Northstar and start it again. It will ask for your key.";
const UNAVAILABLE = "Northstar couldn't finish reading it right now. Try again in a few minutes.";
const UNREACHABLE = "Couldn't reach Northstar. Nothing was added.";
// A timeout: the import may still have finished. Sending the same file again is safe: an unchanged
// resume stores nothing and calls no model, and the answer says it was already added.
export const RESUME_TIMED_OUT =
  "No answer in time. Wait a minute, then add the same file again: if it was already added, Northstar will say so.";
export const SIGNED_OUT = "You've been signed out. Sign in again, then add your resume.";

// What's wrong with the chosen file before it is sent, or null when it can go.
export function fileProblem(file: { name: string; size: number }): string | null {
  const dot = file.name.lastIndexOf(".");
  const ext = dot < 0 ? "" : file.name.slice(dot).toLowerCase();
  if (![".pdf", ".docx", ".txt", ".md"].includes(ext)) return TYPE_FIX;
  if (file.size === 0) return UNREADABLE;
  if (file.size > MAX_RESUME_BYTES) return SIZE_FIX;
  return null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The number refers to an entry the reader found, never a page or line in the original file.
function mismatchWords({ reason, itemNumber }: z.infer<typeof Mismatch>): string {
  switch (reason) {
    case "refused":
      return "The resume reader declined this file. Check that the file contains only your resume and try again.";
    case "truncated":
      return "The resume reader stopped before it finished. Try a shorter copy with your most relevant work.";
    case "invalid_output":
      return "Northstar read the file but couldn't use the result. Try again with a simple, single-column copy.";
    case undefined:
      return "Northstar read the file but couldn't verify all the details. Check the names, dates and links, then try again.";
  }
  const fixes = {
    role: ["job", "Keep the job title, employer and dates together."],
    education: ["school entry", "Keep the school, degree and dates together."],
    atom: [
      "work example",
      "The reader couldn’t match enough of the extracted details to the file. Your saved profile is unchanged.",
    ],
    skill: ["skill", "Spell out the skill in your resume."],
    certification: ["certificate", "Keep the full name and date together."],
    link: ["link", "Use https:// at the start of the full web address."],
  } as const;
  const [label, fix] = fixes[reason];
  const item = itemNumber ? `${label} ${itemNumber}` : `a ${label}`;
  return `Northstar read the file but couldn't verify ${item}. ${fix} Then try again.`;
}

// The API's answer in words: its status and, for a file it read, the parsed body.
export function resumeResultWords(
  status: number,
  body: ResumeResult | null,
  error?: string,
): string {
  if (status === 200 && body !== null) {
    switch (body.outcome) {
      case "added": {
        const added = `Added: ${plural(body.jobs, "job", "jobs")} and ${plural(body.lines, "line", "lines")} of experience.`;
        const skipped = body.skippedLinks
          ? ` Northstar skipped ${plural(body.skippedLinks, "link entry", "link entries")} with no full web address. Your file is unchanged. To include a link, use its full address starting with https:// and upload again.`
          : "";
        const partial = body.skippedDetails
          ? ` Northstar left out details it couldn’t verify from ${plural(body.skippedDetails, "entry", "entries")} in your profile. Your file is unchanged.`
          : "";
        return added + partial + skipped + (body.careerDnaLater ? ` ${CAREER_DNA_LATER}` : "");
      }
      case "unchanged": {
        const same = "This is the resume you already added. Nothing changed.";
        return body.careerDnaLater ? `${same} ${CAREER_DNA_LATER}` : same;
      }
      case "unreadable":
        return UNREADABLE;
      case "not_matched":
        return mismatchWords(body);
    }
  }
  if (status === 401) return SIGNED_OUT;
  if (status === 413) return SIZE_FIX;
  if (status === 400) {
    if (error === "too_large" || error === "invalid_input") return SIZE_FIX;
    if (error === "empty") return UNREADABLE;
    return TYPE_FIX;
  }
  if (status === 503 && error === "paused") return PAUSED;
  if (status === 503 && error === "no_key") return NO_KEY;
  return UNAVAILABLE;
}

export { UNREACHABLE };

// The base64 part of a FileReader data URL ("data:<type>;base64,<content>"), or null when it
// isn't one. An empty file's data URL has nothing after the comma.
export function dataUrlBase64(url: string): string | null {
  // indexOf, not a regex: the content is several megabytes.
  const marker = ";base64,";
  const at = url.indexOf(marker);
  if (!url.startsWith("data:") || at < 0 || url.lastIndexOf(",", at) > 4) return null;
  return url.slice(at + marker.length);
}

export type ScanReview = { text: string; ticket: string; confirmed: boolean };
export const DocumentInspectionBody = z.object({
  scan: z
    .union([
      z.object({ kind: z.enum(["damaged", "protected", "limit", "missing", "failed", "digital"]) }),
      z.object({ kind: z.enum(["scan", "mixed"]), text: z.string(), ticket: z.uuid() }),
    ])
    .optional(),
  checked: z.boolean(),
  comments: z.boolean(),
  hiddenText: z.boolean(),
  metadata: z.boolean(),
});
export function needsFileReview(
  name: string,
  info: z.infer<typeof DocumentInspectionBody>,
): boolean {
  if (/\.(txt|md)$/i.test(name)) return false;
  return !info.checked || info.comments || info.hiddenText || info.metadata;
}

export const savedResumeBody = z.object({
  tracks: z.array(z.object({ id: z.uuid(), fileName: z.string(), name: z.string() })).optional(),
  resume: z
    .object({ sourceId: z.uuid(), fileName: z.string(), canName: z.boolean().optional() })
    .nullable(),
});
export function resumeSaved(status: number, body: ResumeResult | null): boolean {
  return status === 200 && (body?.outcome === "added" || body?.outcome === "unchanged");
}
