import { describe, expect, it } from "vitest";
import { appliedWords, downloadWords, pdfBytes } from "./by-hand";

// Words for a job Paul applies to himself (NS-393 slice 2). Synthetic bytes only.
const b64 = (text: string) => Buffer.from(text).toString("base64");

describe("appliedWords", () => {
  it.each([
    ["submitted", "Done. This application now shows as sent."],
    ["not_waiting", "This application isn't waiting for you to apply, so nothing changed."],
    ["not_found", "This application doesn't exist any more."],
    [null, "Couldn't save that right now. Try again in a minute."],
    ["brand_new", "Couldn't save that right now. Try again in a minute."],
  ])("words %s", (code, words) => {
    expect(appliedWords(code)).toBe(words);
  });
});

describe("downloadWords", () => {
  it("says the resume isn't ready yet when there is none", () => {
    expect(downloadWords("not_found")).toBe(
      "The resume for this job isn't ready yet. Northstar makes it first, then asks you to apply.",
    );
  });

  it("says to try again for anything else", () => {
    expect(downloadWords(null)).toBe("Couldn't get the resume right now. Try again in a minute.");
  });
});

describe("pdfBytes", () => {
  it("gives a PDF's bytes back", () => {
    expect(pdfBytes(b64("%PDF-1.7 synthetic"))).toEqual(
      new Uint8Array(Buffer.from("%PDF-1.7 synthetic")),
    );
  });

  it("refuses bytes that aren't a PDF, so nothing else is saved under a PDF's name", () => {
    expect(pdfBytes(b64("<html>not a pdf</html>"))).toBeNull();
  });

  it("refuses text that isn't base64", () => {
    expect(pdfBytes("%%%not base64%%%")).toBeNull();
  });
});
