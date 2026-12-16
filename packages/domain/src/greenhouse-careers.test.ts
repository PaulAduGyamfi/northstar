import { describe, expect, it } from "vitest";
import { portalTenant } from "./generic-package.js";
import {
  brandedGreenhouseJob,
  embeddedGreenhouseJob,
  isBrandedGreenhouseSource,
} from "./greenhouse-careers.js";
import {
  genericApplyUrlOf,
  greenhouseSourceOf,
  oracleApplyUrlOf,
  preparableKind,
} from "./preparable.js";

const site = "https://www.databricks.com/company/careers";
const branded = `${site}/open-positions/job?gh_jid=101`;
const slug = `${site}/team/example-role-101`;
const legacy = { ats: null, url: branded, postingId: null };
const official = {
  ats: "greenhouse",
  postingId: "101",
  url: "https://boards.greenhouse.io/databricks/jobs/101",
};
describe("company links to Greenhouse", () => {
  it("recovers a legacy link, a unique role slug and a typed board record as one job", () => {
    for (const url of [branded, slug, `${slug}?gh_jid=101`, branded.replace("www.", "")]) {
      const source = { ...legacy, url };
      expect(greenhouseSourceOf([source])).toEqual(official);
      expect(preparableKind([source])).toBe("greenhouse");
      expect(genericApplyUrlOf([source])).toBeNull();
      expect(greenhouseSourceOf([source, official])).toEqual(official);
    }
    expect(brandedGreenhouseJob("https://www.mongodb.com/careers/jobs/555")).toEqual({
      board: "mongodb",
      postingId: "555",
    });
    expect(embeddedGreenhouseJob(official.url)).toEqual({ board: "databricks", postingId: "101" });
  });
  it("refuses a merged legacy board for another employer or posting in either order", () => {
    for (const url of [
      "https://boards.greenhouse.io/other/jobs/222",
      "https://job-boards.greenhouse.io/other/jobs/101",
      "https://boards.greenhouse.io/databricks/jobs/222",
    ]) {
      const conflict = { ...legacy, url };
      for (const sources of [
        [legacy, conflict],
        [conflict, legacy],
      ]) {
        expect(greenhouseSourceOf(sources)).toBeNull();
        expect(preparableKind(sources)).toBeNull();
      }
    }
    const same = { ...legacy, url: "https://job-boards.greenhouse.io/databricks/jobs/101?src=x" };
    expect(greenhouseSourceOf([same, legacy])).toEqual(official);
  });
  it.each([
    `${slug}?gh_jid=102`,
    `${branded}&gh_jid=101`,
    `${site}/open-positions/job`,
    "https://www.mongodb.com/careers/jobs/101?gh_jid=102",
    "https://www.mongodb.com./careers/jobs/101?gh_jid=102",
  ])("never falls back to another job, portal or generic form for %s", (url) => {
    const bad = { ...legacy, url };
    expect(isBrandedGreenhouseSource(url)).toBe(true);
    expect(brandedGreenhouseJob(url)).toBeNull();
    expect(portalTenant(url)).toBeNull();
    for (const other of [
      [],
      [official],
      [{ ...legacy, url: "https://company.example/jobs/other" }],
      [
        {
          ...legacy,
          url: "https://tenant.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/2",
        },
      ],
    ]) {
      const sources = [...other, bad];
      expect(greenhouseSourceOf(sources)).toBeNull();
      expect(genericApplyUrlOf(sources)).toBeNull();
      expect(preparableKind(sources)).toBeNull();
    }
  });
  it.each([
    "https://www.mongodb.com/careers/jobs-fair/apply",
    "https://www.databricks.com/company/careers-week/apply",
    "https://example.com/company/careers/role?gh_jid=1",
  ])("keeps unrelated paths eligible for normal handling at %s", (url) => {
    expect(isBrandedGreenhouseSource(url)).toBe(false);
    expect(portalTenant(url)).not.toBeNull();
    expect(genericApplyUrlOf([{ ...legacy, url }])).toBe(url);
  });
  it("does not take a board from arbitrary links, tracking data or inconsistent IDs", () => {
    for (const url of [
      branded.replace("www.", "other."),
      branded.replace(".com/", ".com.example.com/"),
      branded.replace("https:", "http:"),
      branded.replace(".com/", ".com:8123/"),
      `${slug}?gh_jid=11`,
      `${branded}&gh_jid=101`,
      branded.replace("101", "101%2fother"),
      `${site}?gh_jid=101`,
    ])
      expect(brandedGreenhouseJob(url)).toBeNull();
    for (const source of [
      { ...legacy, postingId: "999" },
      { ...official, url: official.url.replace("databricks", "mongodb") },
      {
        ...legacy,
        url: "https://tenant.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/2",
      },
    ]) {
      expect(oracleApplyUrlOf([legacy, source])).toBeNull();
      expect(preparableKind([legacy, source])).toBeNull();
    }
  });
});
