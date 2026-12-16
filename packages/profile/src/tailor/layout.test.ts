import { Document, Packer, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { preserveLayout } from "./layout.js";
import { sampleMaster } from "./test/master.js";

const before = "Developed robust payment systems";
const master = sampleMaster();
master.atoms = [{ roleId: "role-1", id: "one", what: before, how: [], sourceQuote: before }];
const tailored = (text: string) => ({
  summary: [],
  sections: [{ roleId: "role-1", lines: [{ text, atomIds: ["one"] }] }],
  skills: [],
  notClaimed: [],
});
async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([510, 615]);
  page.drawText(before, { font, x: 75, y: 400, size: 11 });
  doc.addPage([510, 615]).drawText("Education", { font, x: 70, y: 390, size: 18 });
  return doc.save();
}
async function makeWord(duplicate = false) {
  return new Uint8Array(
    await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({ children: [new TextRun({ text: before, bold: true })] }),
              new Paragraph(duplicate ? before : "Education"),
            ],
          },
        ],
      }),
    ),
  );
}
it("edits a single PDF line without moving the second page", async () => {
  const bytes = await makePdf();
  const result = await preserveLayout(
    { bytes, format: "pdf" },
    master,
    tailored("Built payment systems"),
  );
  expect(result.text).toContain("Built payment systems");
  expect(result.text).toContain("Education");
  expect(result.edits).toHaveLength(1);
});
it("returns the exact input PDF when an edit exceeds its original width", async () => {
  const bytes = await makePdf();
  const result = await preserveLayout(
    { bytes, format: "pdf" },
    master,
    tailored(`${before} for payment processing`),
  );
  expect(result.bytes).toBe(bytes);
});
it("keeps the original Word bytes when wording is unchanged", async () => {
  const bytes = await makeWord();
  const result = await preserveLayout({ bytes, format: "docx" }, master, tailored(before));
  expect(result.bytes).toBe(bytes);
});
it.runIf(process.env.NORTHSTAR_TEST_OFFICE === "1")(
  "verifies Word lines against local renders and preserves bold formatting",
  async () => {
    const bytes = await makeWord();
    const result = await preserveLayout(
      { bytes, format: "docx" },
      master,
      tailored("Built payment systems"),
    );
    expect(result.text).toContain("Built payment systems");
    expect(result.edits).toHaveLength(1);
    const document = async (data: Uint8Array) =>
      (await JSZip.loadAsync(data)).file("word/document.xml")?.async("string");
    expect(await document(result.bytes)).toBe(
      (await document(bytes))?.replace(before, "Built payment systems"),
    );
  },
  30000,
);
it("never changes one of two identical Word lines", async () => {
  const bytes = await makeWord(true);
  const result = await preserveLayout(
    { bytes, format: "docx" },
    master,
    tailored("Built payment systems"),
  );
  expect(result.bytes).toBe(bytes);
});

it("reuses only accepted edits from the same base and renders the original on rejection", async () => {
  const { baseSha256, reviewedSubstitutions } = await import("./run.js");
  const { REWORDED_RESUME_KEY } = await import("@northstar/domain");
  const base = tailored(before);
  const latest = {
    ...tailored("Built payment systems"),
    layout: "edited",
    [REWORDED_RESUME_KEY]: baseSha256(base),
  };
  const file = { format: "pdf" as const, bytes: await makePdf() };
  const keep = reviewedSubstitutions(latest, base, master, new Set());
  expect(keep.sections[0]?.lines[0]?.text).toBe("Built payment systems");
  const restored = reviewedSubstitutions(latest, base, master, new Set(["one"]));
  expect((await preserveLayout(file, master, restored)).bytes).toEqual(file.bytes);
  expect(
    reviewedSubstitutions(latest, tailored("Different source"), master, new Set()).sections[0]
      ?.lines,
  ).toEqual([]);
});
