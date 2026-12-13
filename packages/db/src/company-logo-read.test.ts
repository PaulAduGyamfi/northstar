import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { companyDomainSuggestion } from "./company-domain-suggestion-schema.js";
import { setCompanyDomain } from "./company-domain-write.js";
import {
  extractOwnDomainFromUrl,
  inferDomainsFromName,
  readCompanyLogoDomains,
  registrableDomain,
} from "./company-logo-read.js";
import type { Db } from "./db.js";
import { company, job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

describe("company logo domain helpers", () => {
  it("extracts a company's own registrable domain while skipping shared ATS and job board hosts", () => {
    expect([
      registrableDomain("careers.stripe.com"),
      registrableDomain("jobs.bbc.co.uk"),
      registrableDomain("boards.greenhouse.io"),
      registrableDomain("jobs.ashbyhq.com"),
      registrableDomain("www.linkedin.com"),
      extractOwnDomainFromUrl("https://apply.datadoghq.com/roles/123"),
      extractOwnDomainFromUrl("https://boards.greenhouse.io/datadog/jobs/123"),
      extractOwnDomainFromUrl("javascript:alert(1)"),
    ]).toEqual(["stripe.com", "bbc.co.uk", null, null, null, "datadoghq.com", null, null]);
  });

  it("infers clean fallback domains from company names", () => {
    expect([
      inferDomainsFromName("Stripe, Inc."),
      inferDomainsFromName("Scale AI"),
      inferDomainsFromName("vercel.com"),
      inferDomainsFromName("   "),
    ]).toEqual([["stripe.com"], ["scale.ai", "scale.com"], ["vercel.com"], []]);
  });
});

describe("readCompanyLogoDomains", () => {
  let db: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    const seeded = await seedApplication(db, "queued");
    candidateId = CandidateId.parse(seeded.candidateId);
  });

  afterEach(async () => {
    await close();
  });

  it("prefers verified company_domain, then suggestions, then non-ATS job URLs, then name fallback", async () => {
    const [co] = await db
      .insert(company)
      .values({ candidateId, name: "Globex Systems" })
      .returning();
    if (!co) throw new Error("no company");

    await db.insert(job).values({
      candidateId,
      companyId: co.id,
      title: "Backend Engineer",
      url: "https://careers.globexhq.com/jobs/42",
      applyUrl: "https://boards.greenhouse.io/globex/jobs/42",
    });

    // Without verified or suggested domains, uses own job URL host first, then name fallback.
    expect(await readCompanyLogoDomains(db, candidateId, "Globex Systems")).toEqual([
      "globexhq.com",
      "globex.com",
    ]);

    // Adding a suggestion puts it ahead of the job URL.
    await db.insert(companyDomainSuggestion).values({
      candidateId,
      companyId: co.id,
      domain: "globexmail.com",
      kind: "suggested",
    });
    expect(await readCompanyLogoDomains(db, candidateId, "Globex Systems")).toEqual([
      "globexmail.com",
      "globexhq.com",
      "globex.com",
    ]);

    // Adding a verified company_domain puts it first.
    await setCompanyDomain(db, {
      candidateId,
      companyId: co.id,
      domain: "globex.dev",
      action: "add",
    });
    expect(await readCompanyLogoDomains(db, candidateId, "Globex Systems")).toEqual([
      "globex.dev",
      "globexhq.com",
      "globex.com",
    ]);
  });
});
