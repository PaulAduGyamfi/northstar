import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MAX_LINKEDIN_FILE_CHARS, WORDED_CODES } from "./profile-grade";

// The web app doesn't import the API, so the page's LinkedIn file limit is a copy of the API's
// MAX_LINKEDIN_CSV_CHARS, read here from its source: a page that sent more would be refused.
it("keeps the page's LinkedIn file limit equal to the API's", () => {
  const api = readFileSync(join(import.meta.dirname, "../../api/src/profile-scan.ts"), "utf8");
  const match = /export const MAX_LINKEDIN_CSV_CHARS = (\d+) \* (\d+);/.exec(api);
  expect(match && Number(match[1]) * Number(match[2])).toBe(MAX_LINKEDIN_FILE_CHARS);
});

// Every finding code the domain lists (PROFILE_FINDING_CODES) has words on the page: a new code
// added there fails here until it is worded, never shown raw or dropped unnoticed.
it("words every finding code the domain can send", () => {
  const domain = readFileSync(
    join(import.meta.dirname, "../../../packages/domain/src/profile-findings.ts"),
    "utf8",
  );
  const block = /export const PROFILE_FINDING_CODES = \{([\s\S]*?)\} as const/.exec(domain)?.[1];
  const codes = [...(block ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  expect(codes.length).toBeGreaterThan(0);
  expect([...WORDED_CODES].sort()).toEqual([...codes].sort());
});
