import { describe, expect, it } from "vitest";
import {
  checkAnswered,
  documentOf,
  leverCheckAnswered,
  leverDocument,
  sendAnswer,
} from "./lever-check.js";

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

describe("how the site answered a form that was sent (NS-575)", () => {
  it("keeps only a finite time and a real status from the page's answer", () => {
    expect(documentOf({ began: 5, status: 200 })).toEqual({ began: 5, status: 200 });
    expect(documentOf({ began: 5, status: 0 })).toEqual({ began: 5, status: null });
    expect(documentOf({ began: 5, status: "200 OK" })).toEqual({ began: 5, status: null });
    expect(documentOf({ began: 5, status: 999 })).toEqual({ began: 5, status: null });
    expect([null, "x", {}, { began: Number.NaN }, { began: "5" }].map(documentOf)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("says nothing about the tests' stand-in document", () => {
    expect(leverDocument(null, {})).toBeNull();
  });

  it("calls a document that began later a new page, with its status", () => {
    const before = { began: 1, status: 200 };
    expect(sendAnswer("form", before, { began: 2, status: 422 })).toEqual({
      endedOn: "form",
      answer: "new_page",
      status: 422,
    });
    // The same document is no answer: its status is the form's own, and is left out.
    expect(sendAnswer("form", before, before)).toEqual({
      endedOn: "form",
      answer: "same_page",
      status: null,
    });
    expect(sendAnswer("form", before, "waiting")).toEqual({
      endedOn: "form",
      answer: "waiting",
      status: null,
    });
    expect(sendAnswer("receipt", null, before)).toEqual({
      endedOn: "receipt",
      answer: "unread",
      status: null,
    });
  });
});
