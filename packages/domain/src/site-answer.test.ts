import { describe, expect, it } from "vitest";
import { readSiteAnswer, SITE_ANSWERS } from "./site-answer.js";

describe("readSiteAnswer", () => {
  it.each(SITE_ANSWERS)("reads the listed code %s as itself", (code) => {
    expect(readSiteAnswer(code)).toBe(code);
  });

  it.each([
    ["an unknown code", "lever_maybe"],
    ["a URL", "https://jobs.example.com/examplecorp/apply"],
    ["a status number", 200],
    ["an object", { code: "ashby_refused" }],
  ])("reads %s as unreadable", (_name, value) => {
    expect(readSiteAnswer(value)).toBe("unreadable");
  });

  it("reads no value as none", () => {
    expect([readSiteAnswer(undefined), readSiteAnswer(null)]).toEqual([null, null]);
  });
});
