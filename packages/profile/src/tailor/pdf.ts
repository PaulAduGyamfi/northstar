import { PDFDocument, type PDFFont } from "pdf-lib";
import { embedResumeFonts, type Face, runs, widthOf } from "./fonts.js";
import { contactLines, HEADERS, renderResumeText, resumeTitle } from "./render.js";
import type { MasterResume, TailoredResume } from "./types.js";

// The ATS-safe PDF resume (TLR-005, NS-145, ADR-0020). It lays out the lines of
// renderResumeText, so the PDF has the plain text's headers, order and locked facts. One column,
// Noto Sans embedded as subsets (NS-424; Helvetica before), text extractable, no tables, images
// or columns.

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
// (a parser would lose the part off the page). `measure` is a text's width in points.
function pieces(word: string, measure: (t: string) => number, width: number): string[] {
  if (measure(word) <= width) return [word];
  const out: string[] = [];
  let current = "";
  for (const ch of word) {
    if (current !== "" && measure(current + ch) > width) {
      out.push(current);
      current = ch;
    } else current += ch;
  }
  if (current !== "") out.push(current);
  return out;
}

// Words greedily packed into lines no wider than `width` points, measured by `measure`.
export function wrapBy(text: string, measure: (t: string) => number, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ").flatMap((w) => pieces(w, measure, width))) {
    const next = current === "" ? word : `${current} ${word}`;
    if (current !== "" && measure(next) > width) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  lines.push(current);
  return lines;
}

// The same in one standard font (the cover letter's Helvetica).
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  return wrapBy(text, (t) => font.widthOfTextAtSize(t, size), width);
}

export async function renderResumePdf(
  resume: TailoredResume,
  master: MasterResume,
): Promise<RenderedPdf> {
  const doc = await PDFDocument.create();
  // Whose resume it is (NS-334), shown by a viewer in place of the file's name or a blob id.
  doc.setTitle(resumeTitle(master), { showInWindowTitleBar: true });
  // Noto Sans (NS-424), so every Latin name and line prints as written.
  const text = renderResumeText(resume, master);
  const fonts = await embedResumeFonts(doc, text);
  const pages = layout(text, fonts, contactLines(master).length > 0, doc);
  return { bytes: await doc.save(), ...pages };
}

// Reuse the same font metrics across the binary search. Only the chosen
// page needs glyph shaping, subsetting and PDF serialization.
export async function pageCounter(master: MasterResume, full: TailoredResume) {
  const fonts = await embedResumeFonts(await PDFDocument.create(), renderResumeText(full, master));
  const hasName = contactLines(master).length > 0;
  return (resume: TailoredResume) => layout(renderResumeText(resume, master), fonts, hasName).pages;
}

function layout(
  text: string,
  fonts: Awaited<ReturnType<typeof embedResumeFonts>>,
  hasName: boolean,
  doc?: PDFDocument,
) {
  const width = PAGE.width - 2 * MARGIN;
  let pages = 1;
  let page = doc?.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - MARGIN;
  let lost = 0;

  // One drawn line: its runs side by side, each in the font that has its characters.
  const draw = (text: string, face: Face, size: number, indent = 0) => {
    const step = size * LEADING;
    if (y - step < MARGIN) {
      pages++;
      page = doc?.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - MARGIN;
    }
    y -= step;
    if (!page) return;
    let x = MARGIN + indent;
    for (const run of runs(face, text).runs) {
      page.drawText(run.text, { x, y, size, font: run.font });
      x += widthOf(face, run.text, size);
    }
  };
  // A source line wrapped to the page, its "?" characters counted once.
  const drawWrapped = (line: string, face: Face, size: number) => {
    lost += runs(face, line).lost;
    const indent = line.startsWith("- ") ? widthOf(face, "- ", size) : 0;
    const parts = wrapBy(line, (t) => widthOf(face, t, size), width - indent);
    for (const [index, part] of parts.entries()) {
      draw(part, face, size, index ? indent : 0);
    }
  };

  // Paul's name (NS-333): the first line, bold and larger, when the master has his contact.
  for (const [index, line] of text.trimEnd().split("\n").entries()) {
    if (hasName && index === 0) {
      drawWrapped(line, fonts.bold, NAME_SIZE);
      continue;
    }
    if (line === "") {
      // A blank line between blocks, as in the text render.
      y -= BODY_SIZE * LEADING * 0.6;
      continue;
    }
    if (HEADER_SET.has(line)) {
      draw(line, fonts.bold, HEADER_SIZE);
      continue;
    }
    drawWrapped(line, fonts.regular, BODY_SIZE);
  }
  return { pages, lost };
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
