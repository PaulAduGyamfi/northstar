import { describe, expect, it } from "vitest";
import { OracleStepFailed } from "./oracle-run.js";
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
    section: async () => ({ ok: true as const, value: { last: false, fields: [], savedItems: 0 } }),
    fill: async () => ({ ok: true as const, value: "filled" as const }),
    submit: async () => ({ ok: true as const, value: "left" as const }),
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

  it("rethrows a page step that threw with its class only, never the value it typed", async () => {
    const site = fake({
      fill: async () => {
        throw new TypeError("locator.fill: typing 'Ada Example 555 0100' timed out");
      },
    });
    const thrown = await fillOracleSections(site, APPROVED, none).catch((e: unknown) => e);
    expect([
      thrown instanceof OracleStepFailed,
      (thrown as Error).message.includes("Ada"),
      (thrown as OracleStepFailed).errorClass,
    ]).toEqual([true, false, "TypeError"]);
  });

  it("stops as unknown past the most sections it walks, never reaching a Submit", async () => {
    const site = fake();
    expect([await fillOracleSections(site, APPROVED, none), site.nexts]).toEqual([
      { kind: "unknown" },
      MAX_ORACLE_SECTIONS,
    ]);
  });
});
