import { z } from "zod";
import { LETTER_ACCEPT, MAX_LETTER_BYTES } from "./cover-letter";
import { dataUrlBase64 } from "./resume";

// The files a job asks for beside the resume and cover letter (#794 item 11, slice B): the
// application page's words and its checks before sending. Plain code, so tests need no browser.
// The API (`/applications/files`) checks the file again: these checks only save a wait.

export const FILE_ACCEPT = LETTER_ACCEPT;

export const FilesView = z.object({
  open: z.boolean(),
  fields: z.array(
    z.object({
      fieldName: z.string(),
      label: z.string(),
      required: z.boolean(),
      added: z.object({ byteSize: z.number().int().positive(), addedAt: z.string() }).nullable(),
    }),
  ),
});
export type FilesView = z.infer<typeof FilesView>;
export type FileField = FilesView["fields"][number];

export const FileSaved = z.object({ outcome: z.enum(["added", "unchanged"]) });

export const FILES_TITLE = "Files this job asks for";
export const FILES_INTRO =
  "This job's form asks for these files too. Add each as a PDF. Northstar never changes them.";
export const FILES_CLOSED =
  "You can add a file only while Northstar is still getting this application ready.";
export const SENDING = "Adding your file…";
const ADDED = "Added. Northstar will put it in this application.";
const SAME = "This is the file you already added. Nothing changed.";
const TYPE_FIX = "Northstar takes a PDF only. Save the file as a PDF and try again.";
const SIZE_FIX = "That file is bigger than 5 MB. Save it as a smaller PDF.";
const EMPTY = "That file is empty. Pick it again.";
const NOT_TAKEN =
  "Northstar couldn't take that file. Rename it to something short, then try again.";
const NOT_OPEN = "This application isn't being made any more, so the file wasn't added.";
const NO_FIELD = "The job's form no longer asks for this file. Nothing was added.";
const NOT_FOUND = "Northstar couldn't find this application. Nothing was added.";
const UNAVAILABLE = "Northstar couldn't save it right now. Try again in a few minutes.";
export const UNREACHABLE = "Couldn't reach Northstar. Nothing was changed.";
const SIGNED_OUT = "You've been signed out. Sign in again, then add the file.";

// One upload field's line: what it is, whether the form requires it, and Paul's file for it.
export function fieldLine(field: FileField, locale?: string): string {
  const need = field.required ? "The form needs this one." : "The form says this one is optional.";
  if (field.added === null) return `${field.label}. ${need} You haven't added it.`;
  const at = new Date(field.added.addedAt);
  const day = Number.isNaN(at.getTime())
    ? null
    : at.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
  return `${field.label}. ${need} ${day === null ? "You added it." : `You added it on ${day}.`}`;
}

// What's wrong with the chosen file before it is sent, or null when it can go.
export function fileProblem(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf")) return TYPE_FIX;
  if (file.size === 0) return EMPTY;
  if (file.size > MAX_LETTER_BYTES) return SIZE_FIX;
  return null;
}

// The API's answer to an upload, in words.
export function fileResultWords(
  status: number,
  body: z.infer<typeof FileSaved> | null,
  error?: string,
): string {
  if (status === 200 && body !== null) return body.outcome === "added" ? ADDED : SAME;
  if (status === 401) return SIGNED_OUT;
  if (status === 413) return SIZE_FIX;
  if (status === 404) return NOT_FOUND;
  if (status === 409) return error === "no_such_field" ? NO_FIELD : NOT_OPEN;
  if (status === 400) {
    if (error === "too_large") return SIZE_FIX;
    if (error === "invalid_input") return NOT_TAKEN;
    if (error === "empty") return EMPTY;
    return TYPE_FIX;
  }
  return UNAVAILABLE;
}

// Said on a To approve card whose package sends files Paul added.
export function sendsFilesLine(labels: readonly string[]): string {
  const names = labels.join(", ");
  return labels.length === 1
    ? `This application also sends a file you added: ${names}. It goes exactly as you added it.`
    : `This application also sends files you added: ${names}. They go exactly as you added them.`;
}

export { dataUrlBase64 };
