import { readPdf, resumeBytesToText } from "../text.js";
import { capPreviewText } from "./preview.js";

// A stranger's uploaded resume as text for the public preview (NS-540, ADR-0086 item 3). It runs
// inside the API's parse worker, with that worker's memory and time limits. Nothing here is
// stored or logged, and a refusal never says why: every failure is the same `unreadable`.

// The most PDF pages read for a stranger (Paul's own limit of 20 is unchanged).
export const PREVIEW_MAX_PAGES = 5;

// The text cut to the preview's 8,000 bytes, and the PDF's page count (null for a DOCX, which has
// none), or a refusal.
export type PreviewText = { ok: true; text: string; pages: number | null } | { ok: false };

export async function previewFileText(
  kind: "pdf" | "docx",
  bytes: Uint8Array,
): Promise<PreviewText> {
  try {
    if (kind === "pdf") {
      // Every page must have a text layer: a page that needs a scan is refused, and no OCR runs
      // for a stranger.
      const { text, pages } = await readPdf(bytes, true, { maxPages: PREVIEW_MAX_PAGES });
      return text.trim() === "" ? { ok: false } : { ok: true, text: capPreviewText(text), pages };
    }
    // The resume upload's DOCX reading: the zip-bomb check, then mammoth. It refuses an empty file.
    const text = await resumeBytesToText("resume.docx", bytes);
    return { ok: true, text: capPreviewText(text), pages: null };
  } catch {
    return { ok: false };
  }
}
