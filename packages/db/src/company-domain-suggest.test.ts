import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answerDomainSuggestion,
  isNamedFor,
  readDomainSuggestions,
  registrableDomain,
  siteDomainOf,
  siteNameKeys,
  suggestCompanyDomain,
} from "./company-domain-suggest.js";
import { companyDomainSuggestion } from "./company-domain-suggestion-schema.js";
import { isSharedDomain, readCompanyDomains, setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { application, company, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Suggested company domains Paul answers (NS-404). Synthetic companies and domains only. The
// seeded company is "Example Corp", so a domain whose registrable label is `example` or
// `examplecorp` carries its name.

const RESTRICT_VIOLATION = "23001";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let applicationId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
});

afterEach(async () => {
  await close();
});

const suggest = (domain: string, app = applicationId) =>
  suggestCompanyDomain(db, { candidateId, applicationId: app, domain });
const answer = (domain: string, ans: "yes" | "no", id = companyId) =>
  answerDomainSuggestion(db, { candidateId, companyId: id, domain, answer: ans });
const open = () => readDomainSuggestions(db, candidateId);
const ownDomains = async (id = companyId) =>
  (await readCompanyDomains(db, candidateId)).find((c) => c.companyId === id)?.domains;

// Another company with an open application.
const otherApplication = async (name = "Globex") => {
  const [co] = await db.insert(company).values({ candidateId, name }).returning();
  if (!co) throw new Error("no company");
  const [j] = await db
    .insert(job)
    .values({ candidateId, companyId: co.id, title: "Engineer", url: "https://example.org/1" })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "submitted" })
    .returning();
  if (!a) throw new Error("no application");
  return { companyId: co.id, applicationId: a.id, jobId: j.id };
};

// A source the seeded job was read from.
const source = (url: string, method: string, forJob = jobId) =>
  db.insert(jobSource).values({ candidateId, jobId: forJob, url, method });

describe("suggestCompanyDomain", () => {
  it("files one suggestion for the application's company, with an event that names no domain", async () => {
    expect(await suggest("Mail.ExampleCorp.com")).toEqual({ filed: true });
    expect(await open()).toEqual([
      {
        companyId,
        company: "Example Corp",
        domain: "mail.examplecorp.com",
        source: "mail",
        jobTitle: null,
      },
    ]);
    const events = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "company.domain_suggested"));
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("examplecorp");
    expect(events[0]?.payload).toMatchObject({ companyId, applicationId });
  });

  it("files nothing for the same company and domain a second time", async () => {
    await suggest("examplecorp.com");
    expect(await suggest("examplecorp.com")).toEqual({
      filed: false,
      reason: "already_suggested",
    });
    expect(await db.select().from(companyDomainSuggestion)).toHaveLength(1);
  });

  it.each([
    ["gmail.com", "shared"],
    ["greenhouse.io", "shared"],
    ["us.greenhouse-mail.io", "shared"],
    ["example.icims.com", "shared"],
    ["example.github.io", "shared"],
    ["co.uk", "shared"],
    ["exаmple.com", "invalid"], // a Cyrillic а
    ["not a domain", "invalid"],
    ["com", "invalid"],
  ])("never offers %s (%s)", async (domain, reason) => {
    expect(await suggest(domain)).toEqual({ filed: false, reason });
    expect(await open()).toEqual([]);
  });

  it.each(["hackerrank.com", "calendly.com", "docusign.net", "example.oraclecloud.com"])(
    "never offers %s, a vendor that writes for many companies",
    async (domain) => {
      expect(await suggest(domain)).toEqual({ filed: false, reason: "shared" });
    },
  );

  it.each(["talentfirm.com", "example-careers.com", "mail.recruiting-vendor.com"])(
    "never offers %s, whose registrable name isn't the company's",
    async (domain) => {
      expect(await suggest(domain)).toEqual({ filed: false, reason: "not_named" });
    },
  );

  it("never offers a domain the company holds, or a name under it", async () => {
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "examplecorp.com",
      action: "add",
    });
    expect(await suggest("examplecorp.com")).toEqual({ filed: false, reason: "held" });
    expect(await suggest("mail.examplecorp.com")).toEqual({ filed: false, reason: "held" });
  });

  it("never offers a domain another company holds, or one above or below it", async () => {
    const other = await otherApplication();
    await setCompanyDomain(db, {
      candidateId,
      companyId: other.companyId,
      domain: "mail.example.com",
      action: "add",
    });
    expect(await suggest("example.com")).toEqual({ filed: false, reason: "claimed" });
    expect(await suggest("mail.example.com")).toEqual({ filed: false, reason: "claimed" });
  });

  it("never offers again a domain the company held before", async () => {
    await setCompanyDomain(db, { candidateId, companyId, domain: "example.net", action: "add" });
    await setCompanyDomain(db, { candidateId, companyId, domain: "example.net", action: "remove" });
    expect(await suggest("example.net")).toEqual({ filed: false, reason: "closed" });
  });

  it("never offers again a domain Paul said no to, for that company only", async () => {
    await suggest("examplecorp.com");
    await answer("examplecorp.com", "no");
    expect(await suggest("examplecorp.com")).toEqual({ filed: false, reason: "closed" });
    // Another company with the same name may still be offered it.
    const other = await otherApplication("Example Corp");
    expect(await suggest("examplecorp.com", other.applicationId)).toEqual({ filed: true });
  });

  it("files nothing for an application that isn't the candidate's", async () => {
    const stranger = await seedApplication(db, "submitted");
    expect(await suggest("examplecorp.com", stranger.applicationId)).toEqual({
      filed: false,
      reason: "unknown_application",
    });
  });

  it("refuses an update or delete of a stored row", async () => {
    await suggest("examplecorp.com");
    expect(
      await sqlState(db.execute(sql`update company_domain_suggestion set domain = 'example.org'`)),
    ).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`delete from company_domain_suggestion`))).toBe(
      RESTRICT_VIOLATION,
    );
  });
});

describe("readDomainSuggestions", () => {
  it("offers a page Northstar read itself whose host's label is the company's name, with its job", async () => {
    await source("https://careers.examplecorp.com/jobs/1", "jsonld");
    expect(await open()).toEqual([
      {
        companyId,
        company: "Example Corp",
        domain: "examplecorp.com",
        source: "site",
        jobTitle: "Backend Engineer",
      },
    ]);
  });

  it("never offers a feed item's, pasted page's or job site's host as a company's site", async () => {
    await source("https://careers.example.com/a", "text");
    await source("https://careers.example.com/b", "model");
    await source("https://boards.greenhouse.io/example/1", "ats_api");
    await source("https://careers-example.icims.com/1", "jsonld");
    expect(await open()).toEqual([]);
  });

  it("offers nothing for a closed application's job", async () => {
    await source("https://careers.examplecorp.com/jobs/1", "jsonld");
    await db
      .update(application)
      .set({ status: "rejected" })
      .where(eq(application.id, applicationId));
    expect(await open()).toEqual([]);
  });

  it("lists the mail ones first, newest first, then the site ones", async () => {
    await source("https://careers.examplecorp.com/jobs/1", "jsonld");
    await suggest("example.org");
    await suggest("example.net");
    expect((await open()).map((s) => s.domain)).toEqual([
      "example.net",
      "example.org",
      "examplecorp.com",
    ]);
  });
});

describe("answerDomainSuggestion", () => {
  it("adds the domain as Paul's own on Yes, and the suggestion is gone", async () => {
    await suggest("examplecorp.com");
    expect(await answer("examplecorp.com", "yes")).toEqual({ ok: true });
    expect(await ownDomains()).toEqual(["examplecorp.com"]);
    expect(await open()).toEqual([]);
  });

  it("adds a site suggestion on Yes", async () => {
    await source("https://careers.examplecorp.com/jobs/1", "jsonld");
    expect(await answer("examplecorp.com", "yes")).toEqual({ ok: true });
    expect(await ownDomains()).toEqual(["examplecorp.com"]);
  });

  it("hides a suggestion for good on No, with an event that names no domain", async () => {
    await suggest("examplecorp.com");
    expect(await answer("examplecorp.com", "no")).toEqual({ ok: true });
    expect(await open()).toEqual([]);
    const events = await db
      .select({ payload: domainEvent.payload, actor: domainEvent.actor })
      .from(domainEvent)
      .where(eq(domainEvent.type, "company.domain_suggestion_dismissed"));
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe("user");
    expect(JSON.stringify(events)).not.toContain("examplecorp");
    expect(await ownDomains()).toEqual([]);
  });

  it("refuses a domain that isn't an open suggestion, adding nothing", async () => {
    for (const ans of ["yes", "no"] as const) {
      expect(await answer("example.com", ans)).toEqual({
        ok: false,
        error: { kind: "NotSuggested" },
      });
    }
    expect(await ownDomains()).toEqual([]);
    expect(await db.select().from(companyDomainSuggestion)).toEqual([]);
  });

  it("refuses an open suggestion for another company than its own", async () => {
    await suggest("examplecorp.com");
    const other = await otherApplication();
    expect(await answer("examplecorp.com", "yes", other.companyId)).toEqual({
      ok: false,
      error: { kind: "NotSuggested" },
    });
  });
});

describe("name and domain helpers", () => {
  it("reads a company's name as its site would spell it", () => {
    expect(siteNameKeys("Globex Inc")).toEqual(["globexinc", "globex"]);
    expect(siteNameKeys("Initech")).toEqual(["initech"]);
    expect(siteNameKeys("A.B.")).toEqual([]);
  });

  it("gives a domain's registrable name, keeping three labels under a two-label suffix", () => {
    expect(registrableDomain("mail.globex.com")).toBe("globex.com");
    expect(registrableDomain("jobs.acme.co.uk")).toBe("acme.co.uk");
    expect(registrableDomain("acme.com.cn")).toBe("acme.com.cn");
    expect(registrableDomain("co.uk")).toBeNull();
  });

  it("names a domain for a company only by its registrable label", () => {
    expect(isNamedFor("mail.globex.com", "Globex Inc")).toBe(true);
    expect(isNamedFor("globex.vendor.com", "Globex Inc")).toBe(false);
    expect(isNamedFor("globexcareers.com", "Globex")).toBe(false);
  });

  it("gives an https host's registrable domain, and nothing for anything else", () => {
    expect(siteDomainOf("https://careers.globex.com/jobs")).toBe("globex.com");
    expect(siteDomainOf("http://globex.com/")).toBeNull();
    expect(siteDomainOf("https://globex.com:8443/")).toBeNull();
    expect(siteDomainOf("https://10.0.0.1/")).toBeNull();
    expect(siteDomainOf("not a url")).toBeNull();
  });

  it("refuses the inbox's whole ATS list as shared", () => {
    for (const d of ["icims.com", "jobvite.com", "taleo.net", "successfactors.com"]) {
      expect(isSharedDomain(d)).toBe(true);
    }
  });
});
