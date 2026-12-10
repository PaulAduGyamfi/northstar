import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXES, KINDS, letterFix } from "./dead-letters";

// NS-420: every kind of stuck work a producer records has its own words and its own step forward
// on Status, beside Try again. The kinds are read from packages/db's own list (the web app can't
// import it), so a new kind without them fails here.

const DB = join(import.meta.dirname, "..", "..", "..", "packages", "db", "src");
const APP = join(import.meta.dirname, "..", "app");
const source = readFileSync(join(DB, "dead-letter-write.ts"), "utf8");
const start = source.indexOf("export const DEAD_LETTER_KINDS = [");
const KIND_CODES = [
  ...source.slice(start, source.indexOf("]", start)).matchAll(/"([a-z_.]+)"/g),
].map((m) => m[1] ?? "");

// The page a path opens: `/` is Activity, `/a/b` is app/a/b/page.tsx.
const pageExists = (href: string): boolean => {
  const path = href.split("#")[0] ?? "";
  return existsSync(join(APP, ...path.split("/").filter(Boolean), "page.tsx"));
};

describe("stuck work's steps forward (NS-420)", () => {
  it("reads every kind from packages/db", () => {
    expect(KIND_CODES).toContain("apply.submission");
    expect(KIND_CODES.length).toBeGreaterThanOrEqual(20);
  });

  it.each(KIND_CODES)("has its own words and a step forward to a real page for %s", (kind) => {
    const fix = letterFix(kind);
    expect([
      Object.hasOwn(KINDS, kind),
      fix === null ? false : fix.href.startsWith("/") && pageExists(fix.href),
    ]).toEqual([true, true]);
  });

  it("lists no step for a kind no producer records", () => {
    expect(Object.keys(FIXES).filter((k) => !KIND_CODES.includes(k))).toEqual([]);
  });

  it("gives none for an unknown kind", () => {
    expect(letterFix("toString")).toBeNull();
  });
});
