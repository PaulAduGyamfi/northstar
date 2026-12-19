import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { MAX_PDF_INFLATED_BYTES, pdfWithinLimit } from "./pdf-limit.js";

// The compression-bomb guard for a stranger's PDF (NS-540, ADR-0086 item 3). Synthetic files only.

const fixture = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`./test/fixtures/${name}`, import.meta.url))));

// A minimal PDF whose objects are given as text, and whose last object is a stream with this
// dictionary and data.
function pdfWithStream(dict: string, data: Buffer, extra: string[] = []): Uint8Array {
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
    ...extra.map((o, i) => Buffer.from(`${i + 2} 0 obj\n${o}\nendobj\n`)),
    Buffer.from(`${extra.length + 2} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`),
    data,
    Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
  ]);
}

const spaces = (n: number) => Buffer.alloc(n, 0x20);

describe("pdfWithinLimit (NS-540)", () => {
  it("passes real resume PDFs", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText("Made payment retries idempotent in Go.", { x: 20, y: 700, font });
    expect([
      pdfWithinLimit(fixture("sample.pdf")),
      pdfWithinLimit(fixture("two-column.pdf")),
      pdfWithinLimit(await doc.save()),
    ]).toEqual([true, true, true]);
  });

  it("passes a stream that inflates to exactly the limit", () => {
    const bytes = pdfWithStream("/Filter /FlateDecode", deflateSync(spaces(1000)));
    expect([pdfWithinLimit(bytes, 1000), pdfWithinLimit(bytes, 999)]).toEqual([true, false]);
  });

  it("stops a bomb: a small file whose stream inflates past the limit", () => {
    const bomb = deflateSync(spaces(MAX_PDF_INFLATED_BYTES + 1), { level: 9 });
    expect([
      bomb.length < 64 * 1024,
      pdfWithinLimit(pdfWithStream("/Filter /FlateDecode", bomb)),
    ]).toEqual([true, false]);
  });

  it("measures what the data inflates to, whatever /Length says", () => {
    // The stream's own /Length covers only its first byte; the deflate data runs on past it.
    const data = deflateSync(spaces(5000));
    const bytes = Buffer.from(pdfWithStream("/Filter /FlateDecode", data)).toString("latin1");
    const lying = Buffer.from(bytes.replace(`/Length ${data.length}`, "/Length 1"), "latin1");
    expect(pdfWithinLimit(lying, 4000)).toBe(false);
  });

  it("counts every Flate layer, so nesting can't hide a bomb", () => {
    const inner = deflateSync(spaces(3000));
    const twice = deflateSync(inner);
    const bytes = pdfWithStream("/Filter [/FlateDecode /FlateDecode]", twice);
    // The outer layer inflates to `inner`; the inner one to 3,000 bytes: both count.
    expect([pdfWithinLimit(bytes, 3000 + inner.length), pdfWithinLimit(bytes, 3000)]).toEqual([
      true,
      false,
    ]);
  });

  it("adds the streams up, so many under the limit each can't pass it together", () => {
    const one = pdfWithStream("/Filter /FlateDecode", deflateSync(spaces(600)));
    const two = Buffer.concat([
      Buffer.from(one),
      Buffer.from(pdfWithStream("/Filter /FlateDecode", deflateSync(spaces(600)))),
    ]);
    expect([pdfWithinLimit(one, 1000), pdfWithinLimit(two, 1000)]).toEqual([true, false]);
  });

  it("refuses a filter it can't measure", () => {
    const data = Buffer.from("~>");
    expect(
      [
        "/LZWDecode",
        "/ASCII85Decode",
        "/RunLengthDecode",
        "/JBIG2Decode",
        "/JPXDecode",
        "[/FlateDecode /FlateDecode /FlateDecode]",
      ].map((f) => pdfWithinLimit(pdfWithStream(`/Filter ${f}`, data))),
    ).toEqual([false, false, false, false, false, false]);
  });

  it("refuses a filter given by reference", () => {
    const bytes = pdfWithStream("/Filter 2 0 R", deflateSync(spaces(10)), ["/FlateDecode"]);
    expect(pdfWithinLimit(bytes)).toBe(false);
  });

  it("refuses an encrypted file", () => {
    const bytes = pdfWithStream("/Filter /FlateDecode", deflateSync(spaces(10)), [
      "<< /Filter /Standard /V 1 /R 2 >>",
    ]);
    const encrypted = Buffer.from(
      Buffer.from(bytes)
        .toString("latin1")
        .replace("<< /Root 1 0 R >>", "<< /Root 1 0 R /Encrypt 2 0 R >>"),
      "latin1",
    );
    expect([pdfWithinLimit(bytes), pdfWithinLimit(encrypted)]).toEqual([true, false]);
  });

  it("refuses Flate data that is broken", () => {
    const bytes = pdfWithStream("/Filter /FlateDecode", Buffer.from("not deflate data at all"));
    expect(pdfWithinLimit(bytes)).toBe(false);
  });

  it("lets a JPEG image and an unfiltered stream through without inflating them", () => {
    expect([
      pdfWithinLimit(
        pdfWithStream("/Subtype /Image /Filter /DCTDecode", Buffer.from([0xff, 0xd8, 0xff])),
        1,
      ),
      pdfWithinLimit(pdfWithStream("", spaces(100)), 1),
    ]).toEqual([true, true]);
  });
});
