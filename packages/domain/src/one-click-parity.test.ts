import { describe, expect, it } from "vitest";
import { type ArmPage, armPageFits, PREFILL_HOSTS } from "./one-click.js";

// The API decides where an armed application may be filled (ADR-0080) with its own copy of the
// extension's page rules, because the server never sees the tab otherwise. This test loads the
// extension's code by path and checks both give the same answer on every case, so they can't drift
// apart. It reads source only, with no browser or network. Change both together.

const EXTENSION = (file: string) =>
  new URL(`../../../apps/extension/src/${file}`, import.meta.url).href;

type Contact = { firstName: string; lastName: string; email: string; phone: string | null };
type Prefill = {
  ADAPTERS: Record<string, { hosts: readonly string[] }>;
  prefillPlan: (
    pkg: {
      handoffId: string;
      applicationId: string;
      ats: string;
      applyUrl: string;
      contact: Contact;
      fields: Record<string, string>;
    },
    tabUrl: string,
  ) => { ok: boolean };
};
type ByHand = {
  byHandSite: (url: string) => string | null;
  labelFillTarget: (url: string, fillAt: { host: string; pathPrefix: string }) => unknown;
};
const loadPrefill = async () =>
  (await import(/* @vite-ignore */ EXTENSION("prefill.ts"))) as Prefill;
const loadByHand = async () => (await import(/* @vite-ignore */ EXTENSION("by-hand.ts"))) as ByHand;

const CONTACT: Contact = {
  firstName: "Jo",
  lastName: "Example",
  email: "jo@example.com",
  phone: null,
};
const ID = "00000000-0000-4000-8000-000000000001";

const TABS = [
  "https://boards.greenhouse.io/acme/jobs/123",
  "https://boards.greenhouse.io/acme/jobs/123/",
  "https://boards.greenhouse.io/acme/jobs/124",
  "https://job-boards.greenhouse.io/acme/jobs/123",
  "https://jobs.lever.co/acme/abc/apply",
  "https://jobs.lever.co./acme/abc/apply",
  "https://JOBS.LEVER.CO/acme/abc/apply",
  `https://jobs.ashbyhq.com/globex/${ID}/application`,
  `https://jobs.ashbyhq.com/globex/${ID}x/application`,
  "https://jobs.smartrecruiters.com/Initech/1001",
  "https://careers.example.com/jobs/7/apply",
  "https://careers.example.com./jobs/7",
  "https://careers.example.com:8443/jobs/7",
  "http://careers.example.com/jobs/7",
  "https://careers.example.com.evil.example.org/jobs/7",
  "https://www.google.com/about/careers/applications/apply/1",
  "https://www.google.com/search?q=jobs",
  "https://careers.google.com/jobs/1",
  "https://apply.deloitte.com/careers/1",
  "https://jobs.apple.com/en-us/details/1",
  "not a url",
];

const PACKAGES = [
  { ats: "greenhouse", applyUrl: "https://boards.greenhouse.io/acme/jobs/123" },
  { ats: "lever", applyUrl: "https://jobs.lever.co/acme/abc/apply" },
  { ats: "ashby", applyUrl: `https://jobs.ashbyhq.com/globex/${ID}/application` },
  { ats: "smartrecruiters", applyUrl: "https://jobs.smartrecruiters.com/Initech/1001" },
];
const FILL_ATS = [
  { host: "careers.example.com", pathPrefix: "" },
  { host: "jobs.ashbyhq.com", pathPrefix: `/globex/${ID}` },
  { host: "CAREERS.EXAMPLE.COM", pathPrefix: "/jobs" },
];
const SITES = ["google", "deloitte", "apple"] as const;

describe("the API's page rule matches the extension's (NS-522, ADR-0080)", () => {
  it("lists the same hosts for each ATS as the extension's pre-fill", async () => {
    const { ADAPTERS } = await loadPrefill();
    const theirs = Object.fromEntries(
      Object.entries(ADAPTERS).map(([ats, a]) => [ats, [...a.hosts]]),
    );
    expect(PREFILL_HOSTS).toEqual(theirs);
  });

  it("fits a deterministic package wherever the extension's prefillPlan would fill it", async () => {
    const { prefillPlan } = await loadPrefill();
    for (const pkg of PACKAGES) {
      const page: ArmPage = { kind: "package", ...pkg };
      const ours = TABS.map((tab) => armPageFits(tab, page));
      const theirs = TABS.map(
        (tab) =>
          prefillPlan(
            { handoffId: ID, applicationId: ID, contact: CONTACT, fields: {}, ...pkg },
            tab,
          ).ok,
      );
      expect(ours).toEqual(theirs);
    }
  });

  it("fits a label fill wherever the extension's labelFillTarget would fill it", async () => {
    const { labelFillTarget } = await loadByHand();
    for (const fillAt of FILL_ATS) {
      const page: ArmPage = { kind: "label", fillAt };
      expect(TABS.map((tab) => armPageFits(tab, page))).toEqual(
        TABS.map((tab) => labelFillTarget(tab, fillAt) !== null),
      );
    }
  });

  it("fits a by-hand site wherever the extension's byHandSite names it", async () => {
    const { byHandSite } = await loadByHand();
    for (const site of SITES) {
      const page: ArmPage = { kind: "by_hand_site", site };
      expect(TABS.map((tab) => armPageFits(tab, page))).toEqual(
        TABS.map((tab) => byHandSite(tab) === site),
      );
    }
  });
});
