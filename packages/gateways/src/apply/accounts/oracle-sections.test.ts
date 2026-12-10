import { describe, expect, it } from "vitest";
import {
  fillOracleSections,
  MAX_ORACLE_SECTIONS,
  type OracleSectionSite,
} from "./oracle-sections.js";

// The section walk's own limits (NS-391 slice 3c), on a fake page.

const APPROVED = { values: [], signature: null };
const none = () => null;

function fake(over: Partial<OracleSectionSite> = {}): OracleSectionSite & { nexts: number } {
  const site = {
    nexts: 0,
    section: async () => ({ ok: true as const, value: { last: false, fields: [] } }),
    fill: async () => ({ ok: true as const, value: "filled" as const }),
    next: async () => {
      site.nexts++;
      return { ok: true as const, value: "next" as const };
    },
    ...over,
  };
  return site;
}

describe("fillOracleSections", () => {
  it("hands a challenge on a section to Paul as that challenge", async () => {
    const site = fake({ section: async () => ({ ok: false, challenge: "captcha" }) });
    expect(await fillOracleSections(site, APPROVED, none)).toEqual({
      kind: "challenge",
      challenge: "captcha",
    });
  });

  it("stops as unknown past the most sections it walks, never reaching a Submit", async () => {
    const site = fake();
    expect([await fillOracleSections(site, APPROVED, none), site.nexts]).toEqual([
      { kind: "unknown" },
      MAX_ORACLE_SECTIONS,
    ]);
  });
});
