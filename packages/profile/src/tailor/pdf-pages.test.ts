import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pdfPageCount } from "./pdf.js";

// How many pages a stored resume PDF has (NS-413), for the "Fits on one page" check.
describe("pdfPageCount", () => {
  it("counts a PDF's pages", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    expect(await pdfPageCount(await doc.save())).toBe(2);
  });

  it("answers unknown for bytes that aren't a PDF, never one page", async () => {
    expect(await pdfPageCount(new TextEncoder().encode("%PDF-1.7 synthetic"))).toBeNull();
  });
});
