import { isSharedDomain } from "@northstar/db";
import { ATS_DOMAINS, SHARED_DOMAINS } from "@northstar/inbox";
import { describe, expect, it } from "vitest";

// The inbox drops shared sender domains before offering a company domain (NS-404), and the
// database refuses them again. This package depends on both, so it holds the two lists together:
// every domain the inbox counts as shared must be one the database refuses.

describe("shared mail domains, inbox and database", () => {
  it("refuses in the database every domain the inbox counts as shared", () => {
    const missing = [...new Set([...ATS_DOMAINS, ...SHARED_DOMAINS])].filter(
      (d) => !isSharedDomain(d),
    );
    expect(missing).toEqual([]);
  });
});
