import { PDFDocument, type PDFFont, StandardFonts } from "pdf-lib";
import { encodable, type RenderedPdf, unencodable, wrap } from "../tailor/pdf.js";
import { coverLetterParagraphs, type LetterFrame, signatureName } from "./frame.js";
import type { CoverLetterDraft } from "./schema.js";

// A drafted cover letter as the PDF a form's cover letter upload takes (NS-390 slice 3). The same
// plain layout as the resume (ADR-0020): one column, Helvetica, nothing embedded, text a parser
// can read back. It lays out coverLetterParagraphs only, so the PDF says nothing the checked body
// and the fixed frame don't. Only call it with a body validateCoverLetter passed.

const PAGE = { width: 612, height: 792 };
const MARGIN = 72;
const BODY_SIZE = 11;
const LEADING = 1.4;

// The file's title, as a viewer shows it: whose letter it is, never a company or job.
export function coverLetterTitle(frame: Pick<LetterFrame, "firstName" | "lastName">): string {
  const name = signatureName(frame);
  return name === null ? "Cover letter" : `${name} cover letter`;
}

export async function renderCoverLetterPdf(
  draft: CoverLetterDraft,
  frame: LetterFrame,
): Promise<RenderedPdf> {
  const doc = await PDFDocument.create();
  doc.setTitle(coverLetterTitle(frame), { showInWindowTitleBar: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const width = PAGE.width - 2 * MARGIN;
  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - MARGIN;
  const step = BODY_SIZE * LEADING;
  // Counted for a later slice of NS-424; nothing refuses a letter on it yet.
  let lost = 0;

  const draw = (text: string, f: PDFFont) => {
    if (y - step < MARGIN) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - MARGIN;
    }
    y -= step;
    page.drawText(text, { x: MARGIN, y, size: BODY_SIZE, font: f });
  };

  for (const [index, paragraph] of coverLetterParagraphs(draft, frame).entries()) {
    // A blank line between paragraphs.
    if (index > 0) y -= step;
    // The sign-off's name sits on its own line under "Sincerely,".
    for (const line of paragraph.split("\n")) {
      lost += unencodable(font, line);
      for (const part of wrap(encodable(font, line), font, BODY_SIZE, width)) draw(part, font);
    }
  }
  return { bytes: await doc.save(), pages: doc.getPageCount(), lost };
}
