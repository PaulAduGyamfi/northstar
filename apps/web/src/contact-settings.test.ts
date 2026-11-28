import { describe, expect, it } from "vitest";
import { contactBody, fixLines, initialForm, saveWords } from "./contact-settings";

// "Your contact details" (NS-298 slice 1): the form's start, the body it sends, and every answer
// in plain words. Synthetic people and example.com addresses only.

const ADA = { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null };

describe("initialForm (NS-298)", () => {
  it("starts empty before any details are saved", () => {
    expect(initialForm(null)).toEqual({ firstName: "", lastName: "", email: "", phone: "" });
  });

  it("starts from the saved details, with an empty phone box when there is none", () => {
    expect(initialForm(ADA)).toEqual({ ...ADA, phone: "" });
  });
});

describe("contactBody (NS-298)", () => {
  it("sends no phone when the phone box is empty or only spaces", () => {
    expect(JSON.parse(contactBody({ ...ADA, phone: "  " }))).toEqual(ADA);
  });

  it("sends the phone when one is typed", () => {
    expect(JSON.parse(contactBody({ ...ADA, phone: "+1 555 0100" })).phone).toBe("+1 555 0100");
  });
});

describe("fixLines (NS-298)", () => {
  it("says what to fix for each refused field, in order", () => {
    expect(fixLines("invalid:email,phone")).toEqual([
      "Your email needs to be one address, like name@example.com.",
      "Your phone number can be up to 40 characters, on one line, or left empty.",
    ]);
  });

  it("leaves out a field it doesn't know, never showing it raw", () => {
    expect(fixLines("invalid:colour,firstName")).toEqual([
      "Your first name needs 1 to 100 characters, on one line.",
    ]);
  });

  it("gives nothing for an error that isn't a field refusal", () => {
    expect([fixLines("unavailable"), fixLines(undefined)]).toEqual([[], []]);
  });
});

describe("saveWords (NS-298)", () => {
  it("says it was saved, or that it already was", () => {
    expect([saveWords(200, true, undefined), saveWords(200, false, undefined)]).toEqual([
      ["Saved. Applications will use these details."],
      ["Already saved."],
    ]);
  });

  it("lists what to fix on a refusal", () => {
    expect(saveWords(400, null, "invalid:lastName")).toEqual([
      "Not saved yet:",
      "Your last name needs 1 to 100 characters, on one line.",
    ]);
  });

  it("asks to check each box when a refusal names no known field", () => {
    expect(saveWords(400, null, "invalid_input")).toEqual(["Not saved: check each box."]);
  });

  it("asks to sign in again, or to try again later", () => {
    expect([saveWords(401, null, undefined), saveWords(503, null, undefined)]).toEqual([
      ["Not saved: sign in again."],
      ["Not saved. Try again in a moment."],
    ]);
  });
});
