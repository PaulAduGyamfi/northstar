import { z } from "zod";

// Words for a job Paul applies to himself (NS-393 slice 2): Google careers, Deloitte and Apple, which
// Northstar never opens. He downloads the resume made for the job, applies on the site, then
// says so here. Plain code, tested.

export const BY_HAND_HINT =
  "Use this resume when you apply. Once you have sent it, tell Northstar here.";
export const DOWNLOAD_LABEL = "Download your resume for this job";
export const APPLIED_LABEL = "I applied";

// The API's answer to GET /applications/by-hand-resume.
export const ByHandResumeBody = z.object({ pdfBase64: z.string(), fileName: z.string() });

// What the download says when it can't give the file: a code from the API, or null for no answer.
export function downloadWords(code: unknown): string {
  return code === "not_found"
    ? "The resume for this job isn't ready yet. Northstar makes it first, then asks you to apply."
    : "Couldn't get the resume right now. Try again in a minute.";
}

// What "I applied" says: the API's result or refusal code, or null for no answer.
export function appliedWords(code: unknown): string {
  switch (code) {
    case "submitted":
      return "Done. This application now shows as sent.";
    case "not_waiting":
      return "This application isn't waiting for you to apply, so nothing changed.";
    case "not_found":
      return "This application doesn't exist any more.";
    default:
      return "Couldn't save that right now. Try again in a minute.";
  }
}

// The file's bytes from the API's base64, or null when they aren't a PDF (checked by its first
// bytes), so the browser never saves something else under a PDF's name.
export function pdfBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  return head === "%PDF-" ? bytes : null;
}
