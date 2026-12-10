import { describe, expect, it } from "vitest";
import { byHandHost, byHandSite } from "./by-hand-site.js";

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
    ])
      expect(byHandHost(h)).toBe(true);
  });

  it("leaves other hosts alone", () => {
    for (const h of [
      "boards.greenhouse.io",
      "www.deloitte.com",
      "google.com.example.com",
      "mail.google.com",
    ])
      expect(byHandHost(h)).toBe(false);
  });
});
