import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { inspectDocument, probeDocxLayout } from "./document-readiness.js";

const docx = async (parts: Record<string, string>) => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(parts)) zip.file(name, text);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
};
describe("document readiness", () => {
  it("reports only content flags and never private metadata values", async () => {
    const bytes = await docx({
      "word/document.xml": "<w:document><w:vanish/></w:document>",
      "word/comments.xml": "Private comment",
      "docProps/core.xml": "Private author",
    });
    const result = await inspectDocument("resume.docx", bytes);
    expect(result).toEqual({ checked: true, comments: true, hiddenText: true, metadata: true });
    expect(JSON.stringify(result)).not.toContain("Private");
  });
  it("distinguishes a scanned unflagged file from an unchecked format or broken archive", async () => {
    expect(
      await inspectDocument("resume.docx", await docx({ "word/document.xml": "<w:document/>" })),
    ).toEqual({ checked: true, comments: false, hiddenText: false, metadata: false });
    expect((await inspectDocument("resume.pdf", new Uint8Array())).checked).toBe(false);
    expect((await inspectDocument("resume.docx", new Uint8Array([1, 2, 3]))).checked).toBe(false);
  });
  it("refuses an oversized expanded archive before reading XML", async () => {
    const bytes = await docx({ "word/document.xml": "x".repeat(21 * 1024 * 1024) });
    expect((await inspectDocument("resume.docx", bytes)).checked).toBe(false);
  });
});

it("reports a usable tool and treats missing, timeout and unexpected output as unavailable", async () => {
  expect(await probeDocxLayout(async () => "LibreOffice 24.2")).toBe(true);
  expect(await probeDocxLayout(async () => "other tool")).toBe(false);
  for (const message of ["ENOENT", "timeout"])
    expect(
      await probeDocxLayout(async () => {
        throw new Error(message);
      }),
    ).toBe(false);
});
