import { INVISIBLE_IN_WORK } from "@northstar/profile";
import { plainName } from "@northstar/sources";
import { describe, expect, it } from "vitest";

// NS-374 item 32: a title or company the job-extract route reads from a draft is held to the same
// hidden-character rule as Paul's own fill (the API's `FieldText`: controls, formatting
// characters, line and paragraph separators and INVISIBLE_IN_WORK). packages/sources keeps its own
// copy (`plainName`), since it doesn't depend on packages/profile; this test holds the two equal
// over every code point, so a change to INVISIBLE_IN_WORK can't leave the model's path looser.
const PAUL_FILL_HIDDEN = new RegExp(
  `[\\p{Cc}\\p{Cf}\\u2028\\u2029]|${INVISIBLE_IN_WORK.source}`,
  "u",
);

describe("plainName and Paul's own fill refuse the same characters", () => {
  it("agree on every code point", () => {
    const differ: number[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const ch = String.fromCodePoint(cp);
      const name = `a${ch}b`;
      const refusedByFill = PAUL_FILL_HIDDEN.test(name);
      const refusedHere = plainName(name) === null;
      if (refusedByFill !== refusedHere) differ.push(cp);
    }
    expect(differ.map((cp) => cp.toString(16))).toEqual([]);
  });
});
