import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TRACKER_CODES } from "@northstar/funnel";
import { describe, expect, it } from "vitest";

// The web's words file keeps its own copy of the tracker's problem codes (NS-510): the browser
// can't import packages/funnel. A code the copy lacks would make the page read a refused file as
// one it couldn't take, so every code the API can send must be in it.
const WEB = readFileSync(join(import.meta.dirname, "../../web/src/tracker-import.ts"), "utf8");

describe("tracker problem codes in the web app", () => {
  it("lists and words every code the API can send", () => {
    const missing = TRACKER_CODES.filter(
      (code) => !WEB.includes(`"${code}",`) || !WEB.includes(`case "${code}":`),
    );
    expect(missing).toEqual([]);
  });
});
