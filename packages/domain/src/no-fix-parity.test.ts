import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NO_FIX_QUESTION_REASONS } from "./by-hand-site.js";

// The web app keeps its own copy of the question stops Paul may finish by hand (`NO_FIX_CODES`,
// apps/web/src/progress.ts), because it doesn't depend on this package. The page offers the job
// site for exactly those, and `transitionApplication` accepts "I applied" for exactly these, so the
// two must agree (robustness pass 2026-12-10, #794). This reads the web file as text only. Change
// both together.

const WEB_PROGRESS = new URL("../../../apps/web/src/progress.ts", import.meta.url);

function webCodes(): string[] {
  const source = readFileSync(WEB_PROGRESS, "utf8");
  const list = source.match(/export const NO_FIX_CODES = \[([^\]]*)\]/)?.[1];
  if (list === undefined) throw new Error("NO_FIX_CODES not found in apps/web/src/progress.ts");
  return [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
}

describe("NO_FIX_QUESTION_REASONS parity with the web app", () => {
  it("lists the same codes as the application page", () => {
    expect([...webCodes()].sort()).toEqual([...NO_FIX_QUESTION_REASONS].sort());
  });
});
