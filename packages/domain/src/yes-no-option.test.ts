import { describe, expect, it } from "vitest";
import { yesNoOption } from "./yes-no-option.js";

const AUTHORIZED = ["Yes, I am authorized to work in the US", "No, I am not authorized"];

describe("yesNoOption (NS-388)", () => {
  it("picks the one option that starts with Yes and a comma for a Yes answer", () => {
    expect(yesNoOption("Yes", AUTHORIZED)).toBe(0);
  });

  it("takes the word followed by a period, colon, hyphen, en dash, em dash or nothing", () => {
    expect(
      ["Yes.", "Yes: I can", "Yes - I can", "Yes – I can", "Yes — I can", "Yes"].map((o) =>
        yesNoOption("yes", [o, "Maybe"]),
      ),
    ).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("refuses when two options start with the answer's word", () => {
    expect(yesNoOption("Yes", ["Yes, full time", "Yes, part time", "No"])).toBeNull();
  });

  it("refuses an option whose words after the mark are negated", () => {
    expect(yesNoOption("No", AUTHORIZED)).toBeNull();
  });

  it("refuses an option with hidden characters", () => {
    expect(yesNoOption("Yes", ["Yes, I am​ authorized", "No"])).toBeNull();
  });

  it("never matches by containment or a word that only starts with Yes", () => {
    expect(
      [
        ["Yesterday"],
        ["Not yes"],
        ["Yes I am authorized"],
        ["No, but I could be"],
        ["I said yes"],
      ].map((options) => yesNoOption("Yes", options)),
    ).toEqual([null, null, null, null, null]);
  });

  it("doesn't take a hyphenated word for the answer's word", () => {
    expect([yesNoOption("Yes", ["Yes-man", "No"]), yesNoOption("No", ["No-show", "Yes"])]).toEqual([
      null,
      null,
    ]);
  });

  it("answers nothing for an answer other than Yes or No", () => {
    expect(yesNoOption("Remote", ["Remote, anywhere", "On-site"])).toBeNull();
  });

  it("doesn't read a full-width Yes as Yes", () => {
    expect(yesNoOption("Yes", ["Ｙｅｓ, I am authorized", "No"])).toBeNull();
  });

  it("refuses an option whose words after the mark qualify the answer", () => {
    expect(
      [
        "Yes, but I will require visa sponsorship",
        "Yes, I am unable to provide proof",
        "Yes, unless relocation is required",
        "Yes, only with sponsorship",
        "Yes, pending my work permit",
        "Yes, I lack authorization",
        "Yes - false",
        "Yes, if sponsored",
        "Yes or no",
      ].map((o) => yesNoOption("Yes", [o, "Other"])),
    ).toEqual([null, null, null, null, null, null, null, null, null]);
  });

  it("refuses a plain Yes option when a full-width twin also starts with Yes", () => {
    expect(yesNoOption("Yes", ["Yes, I am authorized", "Ｙｅｓ, I am authorized"])).toBeNull();
  });

  it("picks a No option whose words after the mark aren't negated", () => {
    expect(yesNoOption("No", ["Yes, I need it", "No, thank you"])).toBe(1);
  });
});
