import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fileToText, MAX_PDF_PAGES, pdfToText, resumeBytesToText } from "./text.js";
import { normalize } from "./validate.js";

const fixture = (name: string) =>
  fileURLToPath(new URL(`./test/fixtures/${name}`, import.meta.url));
const LINES = [
  "Alex Example",
  "Senior Software Engineer, Example Payments",
  "Made payment retries idempotent in Go and Postgres.",
];

describe("fileToText", () => {
  it("reads a .txt or .md resume as UTF-8", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    writeFileSync(join(dir, "r.md"), "# Alex Example\n\n- Wrote the “on-call” runbook.\n");
    expect(await fileToText(join(dir, "r.md"))).toBe(
      "# Alex Example\n\n- Wrote the “on-call” runbook.\n",
    );
  });

  it("reads the text of a .docx resume", async () => {
    const text = await fileToText(fixture("sample.docx"));
    for (const line of LINES) expect(text).toContain(line);
  });

  it("reads the text of a .pdf resume", async () => {
    const text = await fileToText(fixture("sample.pdf"));
    for (const line of LINES) expect(text).toContain(line);
  });

  it("reads a single-column .pdf exactly as pdf.js's plain reading does", async () => {
    expect(await fileToText(fixture("sample.pdf"))).toBe(LINES.join("\n"));
  });

  it("reads a two-column .pdf one column at a time, so each bullet stays whole", async () => {
    // The `two-column-pdf` eval case's content as a real two-column PDF (make-fixtures.py).
    expect(await fileToText(fixture("two-column.pdf"))).toBe(
      [
        "Riley Example",
        "Platform Engineer",
        "EXPERIENCE",
        "Platform Engineer, Northgate Systems",
        "June 2019 – Present",
        "• Rebuilt the deploy pipeline with",
        "GitHub Actions, cutting deploys from",
        "40 minutes to 9.",
        "• Ran the Kubernetes upgrade to 1.29.",
        "",
        "SKILLS",
        "Terraform",
        "Kubernetes",
        "AWS",
        "CERTIFICATIONS",
        "Example Cloud Practitioner (Example Cloud)",
      ].join("\n"),
    );
  });

  it("keeps a wrapped two-column bullet quotable verbatim, as the provenance check needs", async () => {
    const text = normalize(await fileToText(fixture("two-column.pdf")));
    const quote =
      "• Rebuilt the deploy pipeline with GitHub Actions, cutting deploys from 40 minutes to 9.";
    expect(text.includes(normalize(quote))).toBe(true);
  });

  it("refuses other file types by name", async () => {
    await expect(fileToText("/tmp/resume.pages")).rejects.toThrow(
      "resume.pages: only .txt, .md, .docx and .pdf resumes are supported",
    );
  });

  it("names the file when a PDF can't be read", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    writeFileSync(join(dir, "broken.pdf"), "not a pdf");
    await expect(fileToText(join(dir, "broken.pdf"))).rejects.toThrow(
      "broken.pdf: could not read the PDF",
    );
  });

  it("says where it looked when the file isn't there", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    await expect(fileToText(join(dir, "resume.pdf"))).rejects.toThrow(
      `resume.pdf: not found at ${join(dir, "resume.pdf")}`,
    );
  });

  it("refuses a file over 10 MB before parsing it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    writeFileSync(join(dir, "huge.pdf"), Buffer.alloc(10 * 1024 * 1024 + 1));
    await expect(fileToText(join(dir, "huge.pdf"))).rejects.toThrow("huge.pdf: larger than 10 MB");
  });

  it("refuses an empty resume", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    writeFileSync(join(dir, "empty.txt"), "  \n");
    await expect(fileToText(join(dir, "empty.txt"))).rejects.toThrow("empty.txt: no text found");
  });
});

describe("resumeBytesToText", () => {
  it("reads PDF and DOCX bytes exactly as fileToText reads the same file", async () => {
    for (const name of ["sample.pdf", "two-column.pdf", "sample.docx"]) {
      const bytes = new Uint8Array(readFileSync(fixture(name)));
      expect(await resumeBytesToText(name, bytes)).toBe(await fileToText(fixture(name)));
    }
  });

  it("reads text bytes as UTF-8 and keeps a leading byte-order mark, as reading the file did", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-"));
    const content = "\uFEFF# Alex Example\n\n- Wrote the “on-call” runbook.\n";
    writeFileSync(join(dir, "r.md"), content);
    const bytes = new TextEncoder().encode(content);
    expect(await resumeBytesToText("r.md", bytes)).toBe(content);
    expect(await resumeBytesToText("r.md", bytes)).toBe(await fileToText(join(dir, "r.md")));
  });

  it("refuses other file types by name before reading anything", async () => {
    await expect(resumeBytesToText("resume.pages", new Uint8Array([1]))).rejects.toThrow(
      "resume.pages: only .txt, .md, .docx and .pdf resumes are supported",
    );
  });

  it("names only the file's base name, never a path the caller sent", async () => {
    await expect(
      resumeBytesToText("../../secret/broken.pdf", new TextEncoder().encode("not a pdf")),
    ).rejects.toThrow(/^broken\.pdf: could not read the PDF$/);
  });

  it("refuses bytes over 10 MB before parsing them", async () => {
    await expect(
      resumeBytesToText("huge.pdf", new Uint8Array(10 * 1024 * 1024 + 1)),
    ).rejects.toThrow("huge.pdf: larger than 10 MB");
  });

  it("refuses bytes with no text", async () => {
    await expect(resumeBytesToText("empty.txt", new TextEncoder().encode("  \n"))).rejects.toThrow(
      "empty.txt: no text found",
    );
  });
});

describe("pdfToText's page limit", () => {
  // A synthetic PDF with one word on each page.
  async function pdfWithPages(count: number): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < count; i++) {
      doc.addPage([300, 300]).drawText(`Page${i + 1}`, { x: 20, y: 250, size: 12, font });
    }
    return doc.save();
  }

  it("reads a PDF of up to MAX_PDF_PAGES pages", async () => {
    const text = await pdfToText(await pdfWithPages(MAX_PDF_PAGES));
    expect(text).toContain(`Page${MAX_PDF_PAGES}`);
  });

  it("refuses a longer PDF before reading its pages, so a crafted file can't hold the caller", async () => {
    await expect(pdfToText(await pdfWithPages(MAX_PDF_PAGES + 1))).rejects.toThrow(
      "PDF has more than 20 pages",
    );
  });
});
