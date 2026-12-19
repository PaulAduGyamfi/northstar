import { describe, expect, it } from "vitest";
import {
  evaluateProfileRule,
  type PackageFacts,
  PROFILE_RULE_MAX_PER_DAY,
  PROFILE_RULE_NAME,
  PROFILE_RULE_SITES,
  PROFILE_SITE_DAILY_LIMIT,
  parsePolicySet,
  profileSiteSwitch,
} from "./approval.js";
import { profileSiteOf } from "./profile-sites.js";

// A generic package built only from Paul's details: no known adapter, a first-time form and
// answers that count as new. ADR-0050's rule ignores all three.
const fromProfile: PackageFacts = {
  fit: 40,
  adapter: "generic",
  formSeenBefore: false,
  answers: [{ source: "new", freeTextWords: 120 }],
  profileOnly: true,
  site: "ashby",
};
// The sites Paul has switched on in these tests (ADR-0093): the package's own.
const ON = ["ashby"] as const;

describe("evaluateProfileRule (ADR-0050)", () => {
  it("approves a package the Gate found built only from Paul's details", () => {
    expect(evaluateProfileRule(fromProfile, 0, ON, 0)).toEqual({
      auto: true,
      rule: PROFILE_RULE_NAME,
    });
  });

  it("keeps a package waiting when any value isn't Paul's own", () => {
    expect(evaluateProfileRule({ ...fromProfile, profileOnly: false }, 0, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["profile_only"] }],
    });
  });

  it("reads facts stored before NS-407, with no profileOnly, as not from the profile", () => {
    const { profileOnly: _, ...older } = fromProfile;
    expect(evaluateProfileRule(older, 0, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["profile_only"] }],
    });
  });

  it("keeps a package that makes an account waiting", () => {
    expect(evaluateProfileRule({ ...fromProfile, newAccount: true }, 0, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["new_account"] }],
    });
  });

  it("stops at its daily limit", () => {
    expect(evaluateProfileRule(fromProfile, PROFILE_RULE_MAX_PER_DAY, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["daily_limit"] }],
    });
  });

  it("keeps a package waiting when its site isn't one Paul switched on (NS-552)", () => {
    expect(evaluateProfileRule({ ...fromProfile, site: "lever" }, 0, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["site_not_admitted"] }],
    });
  });

  it("keeps every package waiting while no site is switched on (NS-552)", () => {
    expect(evaluateProfileRule(fromProfile, 0, [], 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["site_not_admitted"] }],
    });
  });

  it("keeps a package on a site the rule never sends on waiting (NS-552)", () => {
    expect(evaluateProfileRule({ ...fromProfile, site: null }, 0, PROFILE_RULE_SITES, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["site_not_admitted"] }],
    });
  });

  it("reads facts stored before NS-552, with no site, as not on an admitted site", () => {
    const { site: _, ...older } = fromProfile;
    expect(evaluateProfileRule(older, 0, PROFILE_RULE_SITES, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["site_not_admitted"] }],
    });
  });

  it("keeps a package waiting once the rule made its site's daily limit of approvals (NS-564)", () => {
    expect(evaluateProfileRule(fromProfile, 0, ON, PROFILE_SITE_DAILY_LIMIT.ashby)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["site_daily_limit"] }],
    });
  });

  it("approves the last package under its site's daily limit (NS-564)", () => {
    expect(evaluateProfileRule(fromProfile, 0, ON, PROFILE_SITE_DAILY_LIMIT.ashby - 1)).toEqual({
      auto: true,
      rule: PROFILE_RULE_NAME,
    });
  });

  it("still stops at the 25 across sites while the site is under its own limit (NS-564)", () => {
    expect(evaluateProfileRule(fromProfile, PROFILE_RULE_MAX_PER_DAY, ON, 0)).toEqual({
      auto: false,
      why: [{ rule: PROFILE_RULE_NAME, failed: ["daily_limit"] }],
    });
  });

  it("never approves with no facts", () => {
    expect(evaluateProfileRule(null, 0, ON, 0)).toEqual({ auto: false, why: "missing_facts" });
  });
});

describe("the sites the built-in rule may send on (ADR-0093)", () => {
  it.each([
    ["greenhouse", "https://job-boards.greenhouse.io/examplecorp/jobs/1", "greenhouse"],
    [
      "generic",
      "https://jobs.ashbyhq.com/examplecorp/00000000-0000-4000-8000-000000000001",
      "ashby",
    ],
    ["generic", "https://jobs.lever.co/examplecorp/00000000-0000-4000-8000-000000000001", "lever"],
    ["generic", "https://careers.example.com/jobs/1", null],
    ["generic", "https://apply.workable.com/examplecorp/j/ABC123/", null],
    ["lever", "https://jobs.lever.co/examplecorp/00000000-0000-4000-8000-000000000001", null],
    ["smartrecruiters", "https://jobs.smartrecruiters.com/ExampleCorp/1", null],
    ["generic", "not a url", null],
  ] as const)("names a %s package on %s as %s", (ats, url, site) => {
    expect(profileSiteOf(ats, url)).toBe(site);
  });

  it("keeps every site's daily limit a whole number from 1 to the rule's 25 (ADR-0095)", () => {
    const limits = PROFILE_RULE_SITES.map((site) => PROFILE_SITE_DAILY_LIMIT[site]);
    expect(
      limits.every((n) => Number.isInteger(n) && n >= 1 && n <= PROFILE_RULE_MAX_PER_DAY),
    ).toBe(true);
  });

  it("starts Ashby at 2 a day for its canary, and Greenhouse and Lever at 5 (Paul, 2026-12-19)", () => {
    expect(PROFILE_SITE_DAILY_LIMIT).toEqual({ greenhouse: 5, lever: 5, ashby: 2 });
  });

  it("names each site's opt-in switch under the rule's own switch", () => {
    expect(PROFILE_RULE_SITES.map(profileSiteSwitch)).toEqual([
      "agent:profile-send.greenhouse",
      "agent:profile-send.lever",
      "agent:profile-send.ashby",
    ]);
  });
});

describe("Paul's saved rules (ADR-0050)", () => {
  it("never take the built-in rule's name", () => {
    const parsed = parsePolicySet([{ name: PROFILE_RULE_NAME, kind: "prep_plan" }]);
    expect(parsed.ok).toBe(false);
  });
});
