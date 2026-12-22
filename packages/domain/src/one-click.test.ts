import { describe, expect, it } from "vitest";
import { ARM_TTL_MS, type ArmPage, armPageFits } from "./one-click.js";

const GH: ArmPage = {
  kind: "package",
  ats: "greenhouse",
  applyUrl: "https://boards.greenhouse.io/acme/jobs/123",
};
const SHARED: ArmPage = {
  kind: "label",
  fillAt: { host: "jobs.ashbyhq.com", pathPrefix: "/globex/00000000-0000-4000-8000-000000000001" },
};
const OWN_SITE: ArmPage = {
  kind: "label",
  fillAt: { host: "careers.example.com", pathPrefix: "" },
};

describe("armPageFits (NS-522, ADR-0080)", () => {
  it("fits a deterministic package only on its ATS host at exactly its apply page", () => {
    expect(
      [
        "https://boards.greenhouse.io/acme/jobs/123",
        "https://boards.greenhouse.io/acme/jobs/123/",
        "https://boards.greenhouse.io/acme/jobs/124",
        "https://job-boards.greenhouse.io/acme/jobs/123",
        "http://boards.greenhouse.io/acme/jobs/123",
        "https://boards.greenhouse.io:8443/acme/jobs/123",
        "https://evil.example.com/acme/jobs/123",
      ].map((url) => armPageFits(url, GH)),
    ).toEqual([true, true, false, false, false, false, false]);
  });

  it("fits a label fill only on its host and under its path prefix", () => {
    const posting = "https://jobs.ashbyhq.com/globex/00000000-0000-4000-8000-000000000001";
    expect(
      [
        `${posting}/application`,
        posting,
        `${posting}x/application`,
        "https://jobs.ashbyhq.com/initech/00000000-0000-4000-8000-000000000002/application",
      ].map((url) => armPageFits(url, SHARED)),
    ).toEqual([true, true, false, false]);
  });

  it("fits a company's own site anywhere on its host, a trailing dot read away, and nowhere else", () => {
    expect(
      [
        "https://careers.example.com/jobs/7/apply",
        "https://CAREERS.example.com./jobs/7",
        "https://careers.example.com.evil.example.org/jobs/7",
        "https://other.example.com/jobs/7",
      ].map((url) => armPageFits(url, OWN_SITE)),
    ).toEqual([true, true, false, false]);
  });

  it("fits a by-hand site only on that site", () => {
    const google: ArmPage = { kind: "by_hand_site", site: "google" };
    expect(
      [
        "https://www.google.com/about/careers/applications/apply/1",
        "https://www.google.com/search?q=jobs",
        "https://apply.deloitte.com/careers/1",
      ].map((url) => armPageFits(url, google)),
    ).toEqual([true, false, false]);
  });

  it("fits nothing for an address that isn't one", () => {
    expect([armPageFits("not a url", GH), armPageFits("", OWN_SITE)]).toEqual([false, false]);
  });
});

// NS-602 speeds up the path to a check, never the windows around it: ADR-0080's arm stays 10 minutes.
it("keeps an arm at ADR-0080's 10 minutes", () => {
  expect(ARM_TTL_MS).toBe(600_000);
});
