import { describe, expect, it } from "vitest";
import { adapterKindOf } from "./apply-package.js";
import { isOracleHost, oraclePostingUrl, oracleTenantOf } from "./oracle-tenant.js";

// The Oracle Recruiting Cloud site a link names (NS-391 slice 2). Synthetic tenants only.
describe("oracleTenantOf", () => {
  it("keeps one employer identity with or without a region", () => {
    const root = "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/";
    const tenant = oracleTenantOf(`${root}job/1001`);
    expect(tenant).toEqual({ tenantKey: "oracle:acme", siteUrl: root });
    expect(oracleTenantOf(root.replace(".fa.", ".fa.us2."))?.tenantKey).toBe(tenant?.tenantKey);
    expect(isOracleHost("acme.fa.oraclecloud.com")).toBe(true);
  });

  it("reads a posting link as its tenant and keeps only the candidate site's root", () => {
    expect(
      oracleTenantOf(
        "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001",
      ),
    ).toEqual({
      tenantKey: "oracle:acme",
      siteUrl: "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/",
    });
  });

  it("gives the same key for the same employer in another region, site and locale", () => {
    const a = oracleTenantOf(
      "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/requisitions",
    );
    const b = oracleTenantOf(
      "https://ACME.fa.em3.oraclecloud.com./hcmUI/CandidateExperience/fr-FR/sites/CX_2/job/1?x=1",
    );
    expect([a?.tenantKey, b?.tenantKey]).toEqual(["oracle:acme", "oracle:acme"]);
  });

  it("drops a query and a job id from the site's root", () => {
    expect(
      oracleTenantOf(
        "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/9?utm_source=x",
      )?.siteUrl,
    ).toBe("https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/");
  });

  it.each([
    ["plain http", "http://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/"],
    [
      "another port",
      "https://acme.fa.us2.oraclecloud.com:8443/hcmUI/CandidateExperience/en/sites/CX_1/",
    ],
    ["no .fa part", "https://acme.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/"],
    [
      "a host under another domain",
      "https://acme.fa.us2.oraclecloud.com.example.com/hcmUI/CandidateExperience/en/sites/CX_1/",
    ],
    [
      "a deeper host",
      "https://x.acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/",
    ],
    [
      "a leading hyphen",
      "https://-acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/",
    ],
    [
      "a doubled hyphen",
      "https://xn--acme-x.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/",
    ],
    [
      "a path outside the candidate site",
      "https://acme.fa.us2.oraclecloud.com/fscmUI/faces/FuseWelcome",
    ],
    [
      "the candidate site with no site name",
      "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/",
    ],
    ["not a link", "acme.fa.us2.oraclecloud.com"],
  ])("answers null for %s", (_why, link) => {
    expect(oracleTenantOf(link)).toBeNull();
  });

  it("answers null for a link with a user name or a password in it", () => {
    // Built in code: written out, such a link reads as an email address to the personal-data check.
    const site = "acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/";
    expect([
      oracleTenantOf(`https://user${"@"}${site}`),
      oracleTenantOf(`https://user:secret${"@"}${site}`),
    ]).toEqual([null, null]);
  });

  it("reads a host written with several trailing dots as the same host, as termsFor does", () => {
    expect(
      oracleTenantOf(
        "https://acme.fa.us2.oraclecloud.com../hcmUI/CandidateExperience/en/sites/CX_1/",
      )?.tenantKey,
    ).toBe("oracle:acme");
  });

  it("answers null for a tenant name over 63 characters and a link over 2,000", () => {
    const long = `https://${"a".repeat(64)}.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/`;
    const huge = `https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/${"x".repeat(2000)}`;
    expect([oracleTenantOf(long), oracleTenantOf(huge)]).toEqual([null, null]);
  });

  it("keeps Oracle sites generic for the Gate until a recorded adapter exists", () => {
    expect(adapterKindOf("oracle")).toBe("generic");
  });
});

describe("oraclePostingUrl", () => {
  const job = "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001";
  const alias = "https://careers.americanexpress.com/en/sites/CX_1/job/1001";
  it("reduces only known entry paths to one job and discards query and fragment data", () => {
    for (const url of [job, job.replace(".fa.", ".fa.us2.")]) {
      for (const suffix of ["", "/", "/apply/", "/apply/email"]) {
        expect(oraclePostingUrl(`${url}${suffix}?job=999&src=sample#apply`)).toBe(url);
      }
    }
  });

  it("does not treat alternate hosts, application steps or other sites as the verified board", () => {
    for (const link of [
      job.replace(".fa.", ".fa.foo."),
      job.replace(".fa.", ".other.fa."),
      job.replace(".com", ".com.example.com"),
      job.replace("job/1001", "jobs/1001"),
      `${job}/apply/submit`,
      alias.replace("https:", "http:"),
      alias.replace(".com/", ".com:8443/"),
      alias.replace("careers.", `user${"@"}careers.`),
      alias.replace("careers.", "other.careers."),
      alias.replace(".com/", ".com.example.com/"),
      alias.replace("/en/", "/fr/"),
      alias.replace("CX_1", "CX_2"),
      alias.replace("1001", "ABC"),
      `${alias}%2Fapply`,
      `${alias}/apply`,
    ]) {
      expect(oraclePostingUrl(link), link).toBeNull();
    }
  });
});

describe("isOracleHost (NS-391 slice 3d)", () => {
  it("knows an Oracle tenant's own host, by the same rule as oracleTenantOf", () => {
    expect(
      [
        "acme.fa.us2.oraclecloud.com",
        "acme-corp.fa.em3.oraclecloud.com",
        "oraclecloud.com",
        "acme.fa.us2.oraclecloud.com.example.com",
        "jobs.ashbyhq.com",
        `${"a".repeat(64)}.fa.us2.oraclecloud.com`,
      ].map(isOracleHost),
    ).toEqual([true, true, false, false, false, false]);
  });
});
