import { z } from "zod";
import { BAND_WORDS } from "./career-dna";
import { safeHref } from "./handoffs";
import { REACH_FAILED } from "./plain-words";

// The public Career DNA preview's page (NS-540, ADR-0086 items 2, 8 and 10): plain logic for
// `/try/career-dna`. A visitor's file is checked here, sent once to the API's
// `POST /try/career-dna`, and the answer is worded here. Nothing is kept in the browser: no
// storage, no cookie, no URL. The view is fixed names and bands only, shown as text.

// What the page says before the upload, in plain words (item 8). The box must be ticked.
export const CONSENT_LINES = [
  "Your resume's text goes to Claude, an AI model, once, to build this report.",
  "Northstar keeps nothing. The file, its text and the report are gone when you leave.",
  "The report shows your strengths in words only.",
  "Please use your own resume.",
] as const;
export const CONSENT_LABEL = "I understand, and this is my own resume.";

// The same limits the API holds (PDF or DOCX, 2 MiB), checked first so a wrong file is never sent.
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const KINDS = [".pdf", ".docx"];

// Why this file can't be sent, or null when it can.
export function fileProblem(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (!KINDS.some((k) => name.endsWith(k))) return "Use a PDF or a Word file.";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_FILE_BYTES) return "That file is over 2 MB. Try a smaller copy.";
  return null;
}

// The file's bytes as base64, in chunks so a large file never overflows the call stack.
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// The API's answer when a report was built: fixed names and bands only (`PreviewView`).
export const PreviewBody = z
  .object({
    view: z
      .object({
        archetype: z.string().max(80).nullable(),
        dimensions: z
          .array(
            z
              .object({
                name: z.string().max(80),
                band: z.enum(["not_enough", "low", "medium", "high"]),
              })
              .strict(),
          )
          .min(1)
          .max(20),
        footer: z.string().max(200),
      })
      .strict(),
  })
  .strict();
export type PreviewReport = z.infer<typeof PreviewBody>["view"];

// The report's lines to show, as text.
export function reportRows(view: PreviewReport): { name: string; band: string }[] {
  return view.dimensions.map((d) => ({ name: d.name, band: BAND_WORDS[d.band] }));
}

const BAD_FILE = "Use a PDF or a Word file under 2 MB.";

// What each refusal means for the visitor, by the API's fixed code; never the code itself.
const REFUSAL_WORDS: Record<string, string> = {
  bad_file: BAD_FILE,
  no_consent: "Tick the box first.",
  unreadable: "We couldn't read that file. Try a PDF with real text, not a scan.",
  too_long: "That resume is too long for a quick look. Try a shorter version.",
  busy: "Many people are trying this right now. Try again in a little while.",
  paused: "The preview is resting for today. Try again tomorrow.",
  not_found: "This preview isn't open right now.",
};

// The answer to an upload, as a report or one sentence. `body` is the API's JSON, or null.
export function answerOf(
  status: number | null,
  body: unknown,
): { ok: true; view: PreviewReport } | { ok: false; line: string } {
  if (status === null) return { ok: false, line: REACH_FAILED };
  if (status === 200) {
    const parsed = PreviewBody.safeParse(body);
    return parsed.success
      ? { ok: true, view: parsed.data.view }
      : { ok: false, line: "Something went wrong on our side. Nothing was kept." };
  }
  // A body too big, or not JSON: the server's own refusal of the file.
  if (status === 413 || status === 415) return { ok: false, line: BAD_FILE };
  const code = z.object({ error: z.string() }).safeParse(body);
  const line = code.success ? REFUSAL_WORDS[code.data.error] : undefined;
  if (line) return { ok: false, line };
  if (status === 404) return { ok: false, line: REFUSAL_WORDS.not_found ?? BAD_FILE };
  return { ok: false, line: "Something went wrong on our side. Nothing was kept." };
}

// The waitlist link (item 10): the landing site's, https only, or nothing when it isn't set.
export function waitlistHref(base: string | null): string | null {
  if (base === null) return null;
  const safe = safeHref(base);
  return safe === null ? null : `${safe.replace(/#.*$/, "").replace(/\/$/, "")}/#waitlist`;
}
