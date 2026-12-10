import { readFileSync } from "node:fs";
import { PROFILE_RULE_NAME, PROFILE_SEND_SWITCH } from "@northstar/domain";
import { describe, expect, it } from "vitest";

// migration 0154's check (ADR-0050) names the built-in rule and its switch in SQL; the Gate's code
// names them through these constants. A rename in one place only would let the two disagree.
describe("the profile rule's database check", () => {
  const sqlText = readFileSync(
    new URL("../migrations/0154_profile_rule.sql", import.meta.url),
    "utf8",
  );

  it("names the same rule and switch as the Gate's code", () => {
    expect([
      sqlText.includes(`'${PROFILE_RULE_NAME}'`),
      sqlText.includes(`'${PROFILE_SEND_SWITCH}'`),
    ]).toEqual([true, true]);
  });
});
