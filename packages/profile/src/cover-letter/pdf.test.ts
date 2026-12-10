import { describe, expect, it } from "vitest";
import { pdfToText } from "../text.js";
import { coverLetterParagraphs } from "./frame.js";
import { coverLetterTitle, renderCoverLetterPdf } from "./pdf.js";
import type { CoverLetterDraft } from "./schema.js";

// Synthetic jobs and a synthetic person (the repo is public).
const BODY: CoverLetterDraft = {
  paragraphs: [
    {
      sentences: [
        {
          text: "I wrote the on-call runbook.",
          cites: [{ id: "a", quote: "Wrote the on-call runbook." }],
        },
      ],
    },
    {
      sentences: [
        { text: "We shipped on Thursday.", cites: [{ id: "s", quote: "We shipped on Thursday." }] },
      ],
    },
  ],
  followUps: [],
};
const FRAME = {
  title: "Backend Engineer",
  company: "Globex",
  firstName: "Sam",
  lastName: "Rivera",
};

// Spacing aside: a PDF reader may break or join lines differently from the layout.
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

describe("coverLetterTitle", () => {
  it("names whose letter it is", () => {
    expect(coverLetterTitle(FRAME)).toBe("Sam Rivera cover letter");
  });

  it("says only cover letter when the name isn't a plain name", () => {
    expect(coverLetterTitle({ firstName: "Sam", lastName: null })).toBe("Cover letter");
  });
});

describe("renderCoverLetterPdf", () => {
  it("renders every paragraph of the framed letter so a parser reads it back", async () => {
    const pdf = await renderCoverLetterPdf(BODY, FRAME);
    expect(pdf.pages).toBe(1);
    const text = flat(await pdfToText(pdf.bytes));
    for (const paragraph of coverLetterParagraphs(BODY, FRAME)) {
      expect(text).toContain(flat(paragraph));
    }
  });

  it("starts the PDF with a PDF's own first bytes", async () => {
    const pdf = await renderCoverLetterPdf(BODY, FRAME);
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe("%PDF-");
  });
});
