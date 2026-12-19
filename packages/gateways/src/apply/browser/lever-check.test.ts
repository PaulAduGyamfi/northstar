import { describe, expect, it } from "vitest";
import { checkAnswered, leverCheckAnswered } from "./lever-check.js";

const doc = (field: unknown) => ({ getElementById: () => field });

describe("whether Lever's check answered (NS-569)", () => {
  it("says yes for a filled answer field and no for an empty one", () => {
    expect(leverCheckAnswered(null, doc({ value: "anything" }))).toBe(true);
    expect(leverCheckAnswered(null, doc({ value: "" }))).toBe(false);
  });

  it("says nothing when the page has no such field or can't be asked", () => {
    expect(leverCheckAnswered(null, doc(null))).toBeNull();
    expect(leverCheckAnswered(null, doc({ value: 7 }))).toBeNull();
    expect(leverCheckAnswered(null, {})).toBeNull();
  });

  it("reads anything but a yes or no from the page as unread", () => {
    expect([true, false, null, "tok", 1, undefined].map(checkAnswered)).toEqual([
      true,
      false,
      "unread",
      "unread",
      "unread",
      "unread",
    ]);
  });
});
