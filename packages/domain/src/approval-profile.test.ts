import { describe, expect, it } from "vitest";
import {
  evaluateProfileRule,
  type PackageFacts,
  PROFILE_RULE_MAX_PER_DAY,
  PROFILE_RULE_NAME,
  parsePolicySet,
} from "./approval.js";

// A generic package built only from Paul's details: no known adapter, a first-time form and
// answers that count as new. ADR-0050's rule ignores all three.
const fromProfile: PackageFacts = {
  fit: 40,
  adapter: "generic",
  formSeenBefore: false,
  answers: [{ source: "new", freeTextWords: 120 }],
  profileOnly: true,
};

describe("evaluateProfileRule (ADR-0050)", () => {
  it("approves a package the Gate found built only from Paul's details", () => {
    expect(evaluateProfileRule(fromProfile, 0)).toEqual({ auto: true, rule: PROFILE_RULE_NAME });
  });

  it("keeps a package waiting when any value isn't Paul's own", () => {
    expect(evaluateProfileRule({ ...fromProfile, profileOnly: false }, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["profile_only"] }],
    });
  });

  it("reads facts stored before NS-407, with no profileOnly, as not from the profile", () => {
    const { profileOnly: _, ...older } = fromProfile;
    expect(evaluateProfileRule(older, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["profile_only"] }],
    });
  });

  it("keeps a package that makes an account waiting", () => {
    expect(evaluateProfileRule({ ...fromProfile, newAccount: true }, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["new_account"] }],
    });
  });

  it("stops at its daily limit", () => {
    expect(evaluateProfileRule(fromProfile, PROFILE_RULE_MAX_PER_DAY)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["daily_limit"] }],
    });
  });

  it("never approves with no facts", () => {
    expect(evaluateProfileRule(null, 0)).toEqual({ auto: false, why: "missing_facts" });
  });
});

describe("Paul's saved rules (ADR-0050)", () => {
  it("never take the built-in rule's name", () => {
    const parsed = parsePolicySet([{ name: PROFILE_RULE_NAME, kind: "prep_plan" }]);
    expect(parsed.ok).toBe(false);
  });
});
