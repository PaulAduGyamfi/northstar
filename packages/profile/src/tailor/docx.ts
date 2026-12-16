import { Document, Packer, Paragraph, TextRun } from "docx";
import { contactLines, HEADERS, renderResumeText, resumeTitle } from "./render.js";
import type { MasterResume, TailoredResume } from "./types.js";

// The ATS-safe DOCX resume (TLR-005, NS-145, ADR-0020): the lines of renderResumeText as plain
// paragraphs in one section. Headers are bold; bullets stay "- " text (no numbering, tables or
// columns a parser could scramble).

const HEADER_SET = new Set<string>(HEADERS);

// Characters XML 1.0 forbids (control characters other than tab) become "?", as the PDF does
// for what Helvetica can't encode: a broken file would be worse than a visible "?".
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export async function renderResumeDocx(
  resume: TailoredResume,
  master: MasterResume,
): Promise<Buffer> {
  // Paul's name (NS-333): the first line, bold and larger, when the master has his contact.
  const hasName = contactLines(master).length > 0;
  const paragraphs = renderResumeText(resume, master)
    .trimEnd()
    .split("\n")
    .map(
      (line, index) =>
        new Paragraph({
          ...(line.startsWith("- ") ? { indent: { left: 120, hanging: 120 } } : {}),
          children: [
            new TextRun({
              text: line.replace(FORBIDDEN, "?"),
              bold: HEADER_SET.has(line) || (hasName && index === 0),
              font: "Arial",
              size: hasName && index === 0 ? 28 : 20,
            }),
          ],
        }),
    );
  // The same title as the PDF (NS-334), with XML's forbidden characters made "?" like the lines.
  const doc = new Document({
    title: resumeTitle(master).replace(FORBIDDEN, "?"),
    sections: [{ children: paragraphs }],
  });
  return Packer.toBuffer(doc);
}
