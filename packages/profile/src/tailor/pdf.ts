import { PDFDocument, type PDFFont, StandardFonts } from "pdf-lib";
import { contactLines, HEADERS, renderResumeText, resumeTitle } from "./render.js";
import type { MasterResume, TailoredResume } from "./types.js";

// The ATS-safe PDF resume (TLR-005, NS-145, ADR-0020). It lays out the lines of
// renderResumeText, so the PDF has the plain text's headers, order and locked facts. One column,
// Helvetica (a standard font, nothing embedded, text extractable), no tables, images or columns.

// US Letter in points, with 0.75-inch margins.
const PAGE = { width: 612, height: 792 };
const MARGIN = 54;
const BODY_SIZE = 10;
const HEADER_SIZE = 11;
// Paul's name at the top (NS-333).
const NAME_SIZE = 14;
// Line height as a multiple of the font size.
const LEADING = 1.35;

// `lost`: characters the font can't show, printed as "?" (NS-424). A resume with any is never
// saved, so no employer reads "?ukasz" for "Łukasz".
export type RenderedPdf = { bytes: Uint8Array; pages: number; lost: number };

const HEADER_SET = new Set<string>(HEADERS);

// Text Helvetica can encode: any other character becomes "?", which the re-parse check then
// counts as a missed word, so it shows instead of throwing or vanishing.
export function encodable(font: PDFFont, text: string): string {
  let out = "";
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

// How many characters of `text` the font can't show: each one `encodable` prints as "?".
export function unencodable(font: PDFFont, text: string): number {
  let lost = 0;
  for (const ch of text) {
    try {
      font.encodeText(ch);
    } catch {
      lost += 1;
    }
  }
  return lost;
}

// A word wider than a whole line, cut into pieces that each fit, so nothing runs past the margin
// (a parser would lose the part off the page).
function pieces(word: string, font: PDFFont, size: number, width: number): string[] {
  if (font.widthOfTextAtSize(word, size) <= width) return [word];
  const out: string[] = [];
  let current = "";
  for (const ch of word) {
    if (current !== "" && font.widthOfTextAtSize(current + ch, size) > width) {
      out.push(current);
      current = ch;
    } else current += ch;
  }
  if (current !== "") out.push(current);
  return out;
}

// Words greedily packed into lines no wider than `width` points.
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ").flatMap((w) => pieces(w, font, size, width))) {
    const next = current === "" ? word : `${current} ${word}`;
    if (current !== "" && font.widthOfTextAtSize(next, size) > width) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  lines.push(current);
  return lines;
}

export async function renderResumePdf(
  resume: TailoredResume,
  master: MasterResume,
): Promise<RenderedPdf> {
  const doc = await PDFDocument.create();
  // Whose resume it is (NS-334), shown by a viewer in place of the file's name or a blob id.
  doc.setTitle(resumeTitle(master), { showInWindowTitleBar: true });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const width = PAGE.width - 2 * MARGIN;
  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - MARGIN;
  let lost = 0;

  const draw = (text: string, font: PDFFont, size: number) => {
    const step = size * LEADING;
    if (y - step < MARGIN) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - MARGIN;
    }
    y -= step;
    page.drawText(text, { x: MARGIN, y, size, font });
  };

  // Paul's name (NS-333): the first line, bold and larger, when the master has his contact.
  const hasName = contactLines(master).length > 0;
  for (const [index, line] of renderResumeText(resume, master).trimEnd().split("\n").entries()) {
    if (hasName && index === 0) {
      lost += unencodable(bold, line);
      for (const part of wrap(encodable(bold, line), bold, NAME_SIZE, width)) {
        draw(part, bold, NAME_SIZE);
      }
      continue;
    }
    if (line === "") {
      // A blank line between blocks, as in the text render.
      y -= BODY_SIZE * LEADING * 0.6;
      continue;
    }
    if (HEADER_SET.has(line)) {
      draw(line, bold, HEADER_SIZE);
      continue;
    }
    lost += unencodable(regular, line);
    for (const part of wrap(encodable(regular, line), regular, BODY_SIZE, width)) {
      draw(part, regular, BODY_SIZE);
    }
  }
  return { bytes: await doc.save(), pages: doc.getPageCount(), lost };
}

// How many pages a stored resume PDF has (NS-413), so the app can say it fits on one page. The
// PDF is one Northstar rendered and stored, but a file that doesn't load counts as unknown
// (null), never as one page.
export async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}
