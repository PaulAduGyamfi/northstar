import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { PREVIEW_MAX_BYTES } from "./preview.js";
import { PREVIEW_MAX_PAGES, previewFileText } from "./preview-text.js";

// A stranger's file read for the public preview (NS-540, ADR-0086 item 3). Synthetic files only.

const fixture = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url))));

// A synthetic PDF with the given line on each of `count` pages, or a blank page when it's empty.
async function pdfWithPages(
  count: number,
  line = "Made payment retries idempotent in Go.",
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([300, 300]);
    if (line !== "") page.drawText(`${line} ${i + 1}`, { x: 20, y: 250, size: 8, font });
  }
  return doc.save();
}

describe("previewFileText (NS-540)", () => {
  it("reads a PDF's text and its page count", async () => {
    expect(await previewFileText("pdf", await pdfWithPages(2))).toEqual({
      ok: true,
      text: "Made payment retries idempotent in Go. 1\n\nMade payment retries idempotent in Go. 2",
      pages: 2,
    });
  });

  it("reads a PDF of five pages", async () => {
    const read = await previewFileText("pdf", await pdfWithPages(PREVIEW_MAX_PAGES));
    expect(read.ok && read.pages).toBe(PREVIEW_MAX_PAGES);
  });

  it("refuses a PDF of six pages, below Paul's own limit", async () => {
    expect(await previewFileText("pdf", await pdfWithPages(PREVIEW_MAX_PAGES + 1))).toEqual({
      ok: false,
    });
  });

  it("refuses a PDF page with no text layer instead of reading it with OCR", async () => {
    expect(await previewFileText("pdf", await pdfWithPages(1, ""))).toEqual({ ok: false });
  });

  it("refuses a small PDF whose page text inflates past the limit, before pdf.js reads it", async () => {
    const bomb = deflateSync(Buffer.alloc(64 * 1024 * 1024, 0x20), { level: 9 });
    const bytes = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
      Buffer.from(`2 0 obj\n<< /Filter /FlateDecode /Length ${bomb.length} >>\nstream\n`),
      bomb,
      Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
    ]);
    expect([bytes.length < 128 * 1024, await previewFileText("pdf", bytes)]).toEqual([
      true,
      { ok: false },
    ]);
  });

  it("reads a DOCX's text, with no page count", async () => {
    const read = await previewFileText("docx", fixture("sample.docx"));
    expect([read.ok, read.ok && read.text.includes("Alex Example"), read.ok && read.pages]).toEqual(
      [true, true, null],
    );
  });

  it("refuses bytes that aren't the file they claim to be", async () => {
    const garbage = new TextEncoder().encode("%PDF-1.4 not really a pdf");
    expect([
      await previewFileText("pdf", garbage),
      await previewFileText("docx", new TextEncoder().encode("PK\u0003\u0004 not a zip")),
    ]).toEqual([{ ok: false }, { ok: false }]);
  });

  it("cuts the text to the preview's byte limit, close to the limit", async () => {
    const line = "Wrote the on-call runbook for the payments team.";
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    // Five pages of 60 lines each: about 15,000 bytes of text, well over the limit.
    for (let p = 0; p < PREVIEW_MAX_PAGES; p++) {
      const page = doc.addPage([600, 800]);
      for (let l = 0; l < 60; l++) {
        page.drawText(`${line} ${p}-${l}`, { x: 5, y: 790 - l * 12, size: 6, font });
      }
    }
    const read = await previewFileText("pdf", await doc.save());
    const size = read.ok ? new TextEncoder().encode(read.text).length : -1;
    expect([size <= PREVIEW_MAX_BYTES, size > PREVIEW_MAX_BYTES - 100]).toEqual([true, true]);
  });
});

describe("the pdf.js that reads a stranger's PDF (ADR-0086 item 3)", () => {
  // unpdf's bundled pdf.js files, found from the installed package, never the network.
  const dist = dirname(fileURLToPath(import.meta.resolve("unpdf")));
  const bundled = readdirSync(dist).filter((f) => f.startsWith("pdfjs") && f.endsWith(".mjs"));

  it("has no eval path, so `isEvalSupported: false` has nothing left to turn off (useWasm is off instead)", () => {
    const found = bundled.filter((f) => {
      const code = readFileSync(join(dist, f), "utf8");
      return /\bFunction\(|\beval\(|isEvalSupported/.test(code);
    });
    expect([bundled.includes("pdfjs.mjs"), found]).toEqual([true, []]);
  });
});
