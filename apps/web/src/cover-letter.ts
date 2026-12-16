import { z } from "zod";
import { dataUrlBase64 } from "./resume";

// "Your cover letter" on Settings (NS-390 slice 2a): the page's words and its checks before
// sending. Plain code, so tests need no browser. The API (`/profile/cover-letter`) checks the file
// again: these checks only save a wait on a file it would turn down.

export const COVER_LETTER_HREF = "/settings/cover-letter";
export const LETTER_ACCEPT = ".pdf";
export const MAX_LETTER_BYTES = 5 * 1024 * 1024;

export const LetterView = z.object({
  letter: z.object({ byteSize: z.number().int().positive(), setAt: z.string() }).nullable(),
});
export type LetterView = z.infer<typeof LetterView>;

export const LetterSaved = z.object({ outcome: z.enum(["added", "unchanged"]) });

export const INTRO =
  "Some job forms ask for a cover letter. Add yours as a PDF. Northstar never changes it.";
// How the letter is used (NS-390 slice 2b): only where a form requires one, never unseen.
export const WHEN_SENT =
  "Northstar adds it only when a job form asks for a cover letter. You see it before you approve.";
export const NO_LETTER = "You haven't added a cover letter.";
export const SENDING = "Adding your cover letter…";
const ADDED = "Added. This is now your cover letter.";
const SAME = "This is the cover letter you already added. Nothing changed.";
const TYPE_FIX = "Northstar takes a PDF only. Save your letter as a PDF and try again.";
const SIZE_FIX = "That file is bigger than 5 MB. Save it as a PDF without pictures.";
const EMPTY = "That file is empty. Pick your cover letter again.";
// The API refused the request's shape: a name over 255 characters, or a body too big to read.
const NOT_TAKEN =
  "Northstar couldn't take that file. Rename it to something short, then try again.";
const UNAVAILABLE = "Northstar couldn't save it right now. Try again in a few minutes.";
export const UNREACHABLE = "Couldn't reach Northstar. Nothing was changed.";
const SIGNED_OUT = "You've been signed out. Sign in again, then add your letter.";
export const REMOVED = "Removed. Northstar won't use a cover letter now.";
const NOTHING_TO_REMOVE = "There was no cover letter to remove.";

// When the letter was added, in words ("Added on Dec 10, 2026"), in the browser's own zone.
export function addedLine(setAt: string, locale?: string): string {
  const at = new Date(setAt);
  if (Number.isNaN(at.getTime())) return "You added a cover letter.";
  const day = at.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
  return `You added your cover letter on ${day}.`;
}

// What's wrong with the chosen file before it is sent, or null when it can go.
export function letterProblem(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf")) return TYPE_FIX;
  if (file.size === 0) return EMPTY;
  if (file.size > MAX_LETTER_BYTES) return SIZE_FIX;
  return null;
}

// The API's answer to an upload, in words.
export function letterResultWords(
  status: number,
  body: z.infer<typeof LetterSaved> | null,
  error?: string,
): string {
  if (status === 200 && body !== null) return body.outcome === "added" ? ADDED : SAME;
  if (status === 401) return SIGNED_OUT;
  if (status === 413) return SIZE_FIX;
  if (status === 400) {
    if (error === "too_large") return SIZE_FIX;
    if (error === "invalid_input") return NOT_TAKEN;
    if (error === "empty") return EMPTY;
    return TYPE_FIX;
  }
  return UNAVAILABLE;
}

// The API's answer to a removal, in words.
export function removeResultWords(status: number, removed: boolean | null): string {
  if (status === 200 && removed !== null) return removed ? REMOVED : NOTHING_TO_REMOVE;
  if (status === 401) return SIGNED_OUT;
  return UNAVAILABLE;
}

export { dataUrlBase64 };
export const LetterOffer = z.object({ show: z.boolean() });
