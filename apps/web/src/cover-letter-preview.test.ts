import { describe, expect, it } from "vitest";
import { QueueBody } from "./approvals";
import { LetterBody, SENDS_LETTER } from "./cover-letter-preview";

// The Queue's cover letter words and shapes (NS-390 slice 2b). Invented ids only.
const item = {
  requestId: "r1",
  kind: "application_package",
  subject: "application_package:r1",
  requestedAt: "2026-12-10T12:00:00.000Z",
  edited: false,
};

describe("the Queue's cover letter", () => {
  it("reads an item that sends a letter, and one from an API without the flag", () => {
    const parsed = QueueBody.parse({ items: [{ ...item, coverLetter: true }, item] });
    expect(parsed.items.map((i) => i.coverLetter)).toEqual([true, undefined]);
  });

  it("refuses a flag that isn't yes or no", () => {
    expect(QueueBody.safeParse({ items: [{ ...item, coverLetter: "yes" }] }).success).toBe(false);
  });

  it("reads the API's answer with or without the PDF", () => {
    expect([
      LetterBody.safeParse({ pdfBase64: "JVBERi0=" }).success,
      LetterBody.safeParse({ pdfBase64: null }).success,
      LetterBody.safeParse({}).success,
    ]).toEqual([true, true, false]);
  });

  it("tells Paul the letter goes out exactly as he added it", () => {
    expect(SENDS_LETTER).toBe(
      "This application also sends your own cover letter, exactly as you added it.",
    );
  });
});
