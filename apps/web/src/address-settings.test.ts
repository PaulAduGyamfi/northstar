import { describe, expect, it } from "vitest";
import {
  addressBody,
  addressFixLines,
  addressSaveWords,
  initialAddressForm,
} from "./address-settings";

// "Your postal address" (NS-391): the form's start, the body it sends, and every answer in plain
// words. An invented street and town only.

const HOME = {
  country: "United States",
  addressLine1: "1 Example Way",
  addressLine2: null,
  city: "Testville",
  region: "NY",
  postalCode: "00000",
  county: null,
};

describe("initialAddressForm", () => {
  it("starts empty before an address is saved", () => {
    expect(Object.values(initialAddressForm(null))).toEqual(["", "", "", "", "", "", ""]);
  });

  it("starts from the saved address, with empty boxes for the lines it lacks", () => {
    expect(initialAddressForm(HOME)).toEqual({ ...HOME, addressLine2: "", county: "" });
  });
});

describe("addressBody", () => {
  it("sends no second line or county when those boxes are empty or only spaces", () => {
    const form = { ...initialAddressForm(HOME), addressLine2: "  ", county: "" };
    expect(JSON.parse(addressBody(form))).toEqual(HOME);
  });

  it("sends the second line and county when typed", () => {
    const form = { ...initialAddressForm(HOME), addressLine2: "Unit 2", county: "Test County" };
    expect(JSON.parse(addressBody(form))).toEqual({
      ...HOME,
      addressLine2: "Unit 2",
      county: "Test County",
    });
  });
});

describe("addressFixLines", () => {
  it("says what to fix for each refused field, in order, leaving out unknown names", () => {
    expect(addressFixLines("invalid:city,planet,postalCode")).toEqual([
      "Your city needs 1 to 100 characters, on one line.",
      "Your ZIP code needs 1 to 20 characters, on one line.",
    ]);
  });

  it("says nothing for an answer that isn't a refusal", () => {
    expect([addressFixLines("unavailable"), addressFixLines(undefined)]).toEqual([[], []]);
  });
});

describe("addressSaveWords", () => {
  it("words each answer", () => {
    expect([
      addressSaveWords(200, true, undefined),
      addressSaveWords(200, false, undefined),
      addressSaveWords(400, null, "invalid:country"),
      addressSaveWords(400, null, "invalid:"),
      addressSaveWords(401, null, undefined),
      addressSaveWords(503, null, "unavailable"),
    ]).toEqual([
      ["Saved. Forms that ask for it will use this address."],
      ["Already saved."],
      ["Not saved:", "Your country needs 1 to 100 characters, on one line."],
      ["Not saved: check each box."],
      ["Not saved: sign in again."],
      ["Not saved. Try again in a moment."],
    ]);
  });
});
