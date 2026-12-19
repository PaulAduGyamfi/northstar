import { readFileSync } from "node:fs";
import {
  PROFILE_RULE_NAME,
  PROFILE_RULE_SITES,
  PROFILE_SEND_SWITCH,
  PROFILE_SITE_SWITCH_PREFIX,
} from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { BY_HAND_OFFER_CODES } from "./by-hand-offered-read.js";

// current migration's check (ADR-0050) names the built-in rule and its switch in SQL; the Gate's code
// names them through these constants. A rename in one place only would let the two disagree.
describe("the profile rule's database check", () => {
  const sqlText = readFileSync(
    new URL("../migrations/0195_profile_rule_sites.sql", import.meta.url),
    "utf8",
  );

  it("names the same rule and switch as the Gate's code", () => {
    expect([
      sqlText.includes(`'${PROFILE_RULE_NAME}'`),
      sqlText.includes(`'${PROFILE_SEND_SWITCH}'`),
    ]).toEqual([true, true]);
  });

  it("refuses the same by-hand codes as the Gate's applicationOfferedByHand", () => {
    const listed = /ARRAY\[([^\]]*)\]/.exec(sqlText)?.[1] ?? "";
    const codes = [...listed.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(codes.sort()).toEqual([...BY_HAND_OFFER_CODES].sort());
  });

  it("lists the same job sites and site switch prefix as the Gate's code (NS-552)", () => {
    const listed = /<> ALL \(ARRAY\[([^\]]*)\]\)/.exec(sqlText)?.[1] ?? "";
    const sites = [...listed.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect([sites, sqlText.includes(`'${PROFILE_SITE_SWITCH_PREFIX}' ||`)]).toEqual([
      [...PROFILE_RULE_SITES],
      true,
    ]);
  });
});
