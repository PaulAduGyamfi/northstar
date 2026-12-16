import { describe, expect, it } from "vitest";
import { termsFor } from "./terms.js";

// Terms status per source (ADR-0003). Synthetic links only; nothing is fetched.

describe("termsFor", () => {
  it("treats the regionless and verified branded Oracle hosts as public career feeds", () => {
    for (const host of ["acme.fa.oraclecloud.com", "careers.americanexpress.com"]) {
      expect(termsFor(`https://${host}/`)).toEqual({ source: "oracle", terms: "public-feed" });
    }
  });

  it("names an Oracle Recruiting Cloud candidate site as oracle, read like a careers page (NS-391)", () => {
    expect(
      [
        "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001",
        "https://acme-corp.fa.em3.oraclecloud.com./hcmUI/CandidateExperience/en/sites/CX/",
        "https://acme.fa.us2.oraclecloud.com.example.com/jobs",
        "https://www.oracle.com/careers/",
      ].map(termsFor),
    ).toEqual([
      { source: "oracle", terms: "public-feed" },
      { source: "oracle", terms: "public-feed" },
      { source: "careers-page", terms: "public-feed" },
      { source: "careers-page", terms: "public-feed" },
    ]);
  });

  it("calls YC's own site and Work at a Startup prohibited (NS-288, #477)", () => {
    expect(
      [
        "https://www.ycombinator.com/companies/globex/jobs/abc123-backend-engineer",
        "https://ycombinator.com/jobs",
        "https://account.ycombinator.com/login",
        "https://www.workatastartup.com/jobs/12345",
        "https://workatastartup.com/companies/globex",
      ].map((url) => termsFor(url).terms),
    ).toEqual(["prohibited", "prohibited", "prohibited", "prohibited", "prohibited"]);
  });

  it("leaves HN's own pages alone, where the Who is hiring? thread's postings link (NS-282)", () => {
    expect(termsFor("https://news.ycombinator.com/item?id=1001").terms).not.toBe("prohibited");
  });

  it("refuses a prohibited host written with trailing dots", () => {
    expect(
      [
        "https://www.linkedin.com./jobs/view/1",
        "https://www.workatastartup.com./jobs/1",
        "https://www.ycombinator.com../jobs",
      ].map((url) => termsFor(url).terms),
    ).toEqual(["prohibited", "prohibited", "prohibited"]);
  });

  it("matches YC by host, not by a lookalike that only contains its name", () => {
    expect(termsFor("https://ycombinator.com.example.com/jobs").terms).not.toBe("prohibited");
  });
});
