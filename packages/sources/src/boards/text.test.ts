import { describe, expect, it } from "vitest";
import { decodeEntities } from "../extraction.js";
import { cleanLine, stripInvisible } from "./text.js";

// The form cleanLine had before NS-290, kept only to check the new pass gives the same answer.
const oldCleanLine = (text: string) =>
  stripInvisible(decodeEntities(text.replace(/<[^>]*>/g, " ")))
    .replace(/\s+/g, " ")
    .trim();

describe("cleanLine", () => {
  it("gives the same answer as the old regex form on titles with tags and stray brackets", () => {
    const titles = [
      "Senior <b>Backend</b> Engineer",
      "Engineer <> at Example",
      "Team < 10 people <i>remote</i>",
      "a <b <i> c",
      "<",
      "<<<>",
      "x < y > z",
      "Lead &amp; <em>Mentor</em> &lt;b&gt;",
      "no tags at all",
      "trailing <open",
      "<a href='x'>Example Co</a>: Staff Engineer",
      "",
      ">only a close",
      "one <br/> two\t<p>three</p>",
    ];
    for (const title of titles) expect(cleanLine(title)).toBe(oldCleanLine(title));
  });

  it("strips a title of 500,000 lone open brackets in well under a second", () => {
    const title = `Engineer ${"<".repeat(500_000)}`;
    const started = performance.now();
    const cleaned = cleanLine(title);
    expect(performance.now() - started).toBeLessThan(1000);
    // A "<" with no ">" after it stays text, as before.
    expect(cleaned).toBe(title);
  });
});
