import { describe, expect, it } from "vitest";
import { byHandHost, byHandSite, mayApplyByHand, NO_FIX_QUESTION_REASONS } from "./by-hand-site.js";

// A link carrying a username and password, built so no literal in the file reads like an address.
function withCredentials(url: string): string {
  const u = new URL(url);
  u.username = "user";
  u.password = "pw";
  return u.toString();
}

describe("byHandSite (NS-393)", () => {
  it.each([
    [
      "https://www.google.com/about/careers/applications/jobs/results/100362242737742534-forward-deployed-engineer-iv/",
      "google",
    ],
    ["https://google.com/about/careers/applications/jobs/results/1-x", "google"],
    ["https://careers.google.com/jobs/results/1-x/", "google"],
    ["https://WWW.Google.com./about/careers/applications/", "google"],
    ["https://apply.deloitte.com/careers/JobDetail/Software-Engineer/1", "deloitte"],
    ["https://jobs.apple.com/en-us/details/200000001/backend-engineer", "apple"],
    ["https://JOBS.apple.com./en-gb/details/1", "apple"],
  ])("names %s as %s", (url, site) => {
    expect(byHandSite(url)).toBe(site);
  });

  it.each([
    ["another path on Google's own host", "https://www.google.com/search?q=jobs"],
    [
      "a look-alike host ending in another name",
      "https://www.google.com.example.com/about/careers/applications/",
    ],
    ["a host that only contains the name", "https://evilgoogle.com/about/careers/applications/"],
    ["plain http", "http://www.google.com/about/careers/applications/"],
    ["another port", "https://apply.deloitte.com:8443/careers/"],
    ["credentials in the link", withCredentials("https://apply.deloitte.com/careers/")],
    ["Deloitte's main site", "https://www.deloitte.com/careers"],
    ["Apple's main site", "https://www.apple.com/careers/us/"],
    ["a look-alike of Apple's job site", "https://jobs.apple.com.example.com/en-us/details/1"],
    ["Apple's job site on plain http", "http://jobs.apple.com/en-us/details/1"],
    ["not a URL", "careers.google.com"],
  ])("refuses %s", (_why, url) => {
    expect(byHandSite(url)).toBeNull();
  });
});

describe("byHandHost (NS-393)", () => {
  it("covers every host a by-hand site lives on, whatever the path", () => {
    for (const h of [
      "www.google.com",
      "google.com",
      "careers.google.com",
      "apply.deloitte.com",
      "APPLY.deloitte.com.",
      "jobs.apple.com",
    ])
      expect(byHandHost(h)).toBe(true);
  });

  it("leaves other hosts alone", () => {
    for (const h of [
      "boards.greenhouse.io",
      "www.deloitte.com",
      "google.com.example.com",
      "mail.google.com",
      "www.apple.com",
      "jobs.apple.com.example.com",
    ])
      expect(byHandHost(h)).toBe(false);
  });
});

// Robustness pass 2026-12-10 (#794): when Paul may say he applied himself.
describe("mayApplyByHand", () => {
  it("allows a by-hand site's stop and every question stop Northstar can't fix now", () => {
    expect([
      mayApplyByHand({ apply_by_hand: 1 }),
      ...NO_FIX_QUESTION_REASONS.map((code) => mayApplyByHand({ [code]: 1 })),
    ]).toEqual(Array(1 + NO_FIX_QUESTION_REASONS.length).fill(true));
  });

  it("refuses a stop Northstar can still clear itself, so nothing goes out twice", () => {
    expect([
      mayApplyByHand({}),
      mayApplyByHand({ no_contact: 1 }),
      mayApplyByHand({ no_bank_answer: 1, not_matched: 1, no_setting: 1 }),
      mayApplyByHand({ no_resume_file: 1, browser_off: 1 }),
      // An inherited key is never read as one of the codes.
      mayApplyByHand(Object.create({ too_long: 1 })),
    ]).toEqual([false, false, false, false, false]);
  });
});
