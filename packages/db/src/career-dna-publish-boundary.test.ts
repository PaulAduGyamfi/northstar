import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ADR-0081 item 1: career-dna-publish-write.ts is the only code that writes the card's link
// tables. Every other source file is held to that here: none names them but their schema and the
// write path (tests and migrations aside). It reads packages/db/src only: the schema module isn't
// exported from the package, so no other package can name these tables.

const SRC = new URL(".", import.meta.url);
const ALLOWED = new Set([
  "career-dna-publish-schema.ts",
  "career-dna-publish-write.ts",
  // The barrel re-exports the write path's functions only.
  "index.ts",
]);

function namers(): string[] {
  return readdirSync(SRC)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !ALLOWED.has(f))
    .filter((f) => {
      const text = readFileSync(new URL(f, SRC), "utf8");
      return /careerDnaLink|careerDnaPublishRequest|career_dna_link|career_dna_publish_request/.test(
        text,
      );
    });
}

describe("the card's link tables (NS-525)", () => {
  it("are named only by their schema and the write path", () => {
    expect(namers()).toEqual([]);
  });
});
