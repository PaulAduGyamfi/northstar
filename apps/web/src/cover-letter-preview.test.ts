import { describe, expect, it } from "vitest";
import { batchItems, mayApprove, QueueBody, summarizeOutcomes } from "./approvals";
import { DRAFTED_LETTER, LetterBody, SENDS_LETTER } from "./cover-letter-preview";

// The Queue's cover letter words and shapes (NS-390 slice 2b). Invented ids only.
const item = {
  requestId: "r1",
  kind: "application_package" as const,
  subject: "application_package:r1",
  requestedAt: "2026-12-10T12:00:00.000Z",
  edited: false,
};

describe("the Queue's cover letter", () => {
  it("reads an item that sends a letter, and one from an API without the flag", () => {
    const parsed = QueueBody.parse({
      items: [
        { ...item, coverLetter: "current" },
        { ...item, coverLetter: "changed" },
        { ...item, coverLetter: null },
        item,
      ],
    });
    expect(parsed.items.map((i) => i.coverLetter)).toEqual(["current", "changed", null, undefined]);
  });

  it("refuses a flag that isn't yes or no", () => {
    expect(QueueBody.safeParse({ items: [{ ...item, coverLetter: true }] }).success).toBe(false);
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
      "This application also sends your own cover letter. It goes exactly as you added it, with any details saved inside the file.",
    );
  });

  it("never offers Approve for a letter Paul changed since, nor any letter in a batch", () => {
    const current = { ...item, coverLetter: "current" as const };
    const changed = { ...item, requestId: "r2", coverLetter: "changed" as const };
    const none = { ...item, requestId: "r3", coverLetter: null };
    expect([
      mayApprove(current, new Set()),
      mayApprove(changed, new Set(["r2"])),
      mayApprove(none, new Set()),
      batchItems([current, changed, none]).map((i) => i.requestId),
    ]).toEqual([true, false, true, ["r3"]]);
  });

  it("says why a batch left out a package with a cover letter", () => {
    expect(
      summarizeOutcomes([
        { requestId: "r1", outcome: "approve_alone_letter" },
        { requestId: "r2", outcome: "letter_changed" },
      ]),
    ).toBe(
      "1 application sends your cover letter: open it and approve it on its own. 1 application sends a cover letter you since changed, so it wasn't approved.",
    );
  });
});

describe("the drafted letter's card line (NS-390 slice 3)", () => {
  it("says Northstar wrote it from Paul's stories and to read it first", () => {
    expect(DRAFTED_LETTER).toBe(
      "Northstar wrote a cover letter for this job from your stories and resume. Show it and read it before you approve. To send a different letter, add your own in Settings.",
    );
  });
});
