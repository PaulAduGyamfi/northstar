import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { scanResume } from "./scan.js";
import { resumeBytesToText } from "./text.js";

async function pdf(...pages: string[]) {
  const doc = await PDFDocument.create();
  for (const page of pages) doc.addPage().drawText(page, { x: 20, y: 700, size: 11 });
  return doc.save();
}
const nurse = "Nurse practitioner at a community clinic, triage and home visits";
const writer = "Copywriter at a local newspaper, features and reporting";
it("keeps scan guesses out of imports and combines pages in review order", async () => {
  const mixed = await pdf(nurse, "");
  const original = mixed.slice();
  expect(await scanResume(mixed, async (_, page) => (page === 2 ? writer : ""))).toMatchObject({
    kind: "mixed",
    text: `${nurse}\n\n${writer}`,
  });
  await expect(resumeBytesToText("mixed.pdf", mixed)).rejects.toThrow();
  expect(mixed).toEqual(original);
  expect(await scanResume(await pdf(""), async () => writer)).toMatchObject({
    kind: "scan",
    text: writer,
  });
  expect(await scanResume(await pdf(nurse))).toEqual({ kind: "digital" });
});
it("fails closed on malformed, over-budget, missing or empty reads", async () => {
  const page = await pdf("");
  expect(await scanResume(new Uint8Array([1, 2]))).toEqual({ kind: "damaged" });
  expect(await scanResume(await pdf("", "", "", "", ""))).toEqual({ kind: "limit" });
  expect(await scanResume(page, async () => Promise.reject("missing"))).toEqual({
    kind: "missing",
  });
  expect(await scanResume(page, async () => " ")).toEqual({ kind: "failed" });
  expect(await scanResume(page, async () => Promise.reject(Error("private")))).toEqual({
    kind: "failed",
  });
});
