import { describe, expect, it } from "vitest";
import { SITE_ANSWERS } from "../../../packages/domain/src/site-answer";
import { NOT_PROOF, SITE_ANSWER_WORDS, siteAnswerLines, UNREADABLE_ANSWER } from "./site-answer";

// NS-562 (ADR-0094): the site's answer in fixed words, always marked as not proof.
describe("siteAnswerLines", () => {
  it.each([...SITE_ANSWERS, "unreadable"])("words %s and says it isn't proof", (code) => {
    const lines = siteAnswerLines(code);
    expect([lines.length, lines[0], lines[1]]).toEqual([2, SITE_ANSWER_WORDS[code], NOT_PROOF]);
  });

  it.each(["lever_maybe", "toString", "__proto__", ""])(
    "reads the unknown code %j as couldn't be read",
    (code) => {
      expect(siteAnswerLines(code)).toEqual([UNREADABLE_ANSWER, NOT_PROOF]);
    },
  );

  it("shows nothing for a stop with no answer", () => {
    expect(siteAnswerLines(undefined)).toEqual([]);
  });

  it("never says nothing was sent, only what Northstar saw", () => {
    const all = Object.values(SITE_ANSWER_WORDS).join(" ");
    expect(all).not.toMatch(/nothing was sent|wasn't sent|was not sent|didn't go out\b(?! )/i);
  });

  it("words every code the domain lists and nothing more", () => {
    expect(Object.keys(SITE_ANSWER_WORDS).sort()).toEqual([...SITE_ANSWERS, "unreadable"].sort());
  });
});
