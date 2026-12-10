import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answerDomainSuggestion,
  readDomainSuggestions,
  siteDomainOf,
  siteNameKeys,
  suggestCompanyDomain,
} from "./company-domain-suggest.js";
import { companyDomainSuggestion } from "./company-domain-suggestion-schema.js";
import { readCompanyDomains, setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { application, company, domainEvent, job } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Suggested company domains Paul answers (NS-404). Synthetic companies and domains only. The
// seeded company is "Example Corp" with a job at https://jobs.example.com/…, so `example.com` is
// also a site suggestion; mail tests look at mail ones.

const RESTRICT_VIOLATION = "23001";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const suggest = (domain: string, app = applicationId) =>
  suggestCompanyDomain(db, { candidateId, applicationId: app, domain });
const mailOnes = async () =>
  (await readDomainSuggestions(db, candidateId)).filter((s) => s.source === "mail");

// Another company with an open application, its job on a host that isn't its name.
const otherApplication = async (name = "Globex", url = "https://boards.greenhouse.io/globex/1") => {
  const [co] = await db.insert(company).values({ candidateId, name }).returning();
  if (!co) throw new Error("no company");
  const [j] = await db
    .insert(job)
    .values({ candidateId, companyId: co.id, title: "Engineer", url })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "submitted" })
    .returning();
  if (!a) throw new Error("no application");
  return { companyId: co.id, applicationId: a.id };
};

describe("suggestCompanyDomain", () => {
  it("files one suggestion for the application's company, with an event that names no domain", async () => {
    expect(await suggest("Mail.Acme-Example.com")).toEqual({ filed: true });
    expect(await mailOnes()).toEqual([
      { companyId, company: "Example Corp", domain: "mail.acme-example.com", source: "mail" },
    ]);
    const events = await db
      .select({ type: domainEvent.type, payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "company.domain_suggested"));
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("acme-example");
    expect(events[0]?.payload).toMatchObject({ companyId, applicationId });
  });

  it("files nothing for the same company and domain a second time", async () => {
    await suggest("acme-example.com");
    expect(await suggest("acme-example.com")).toEqual({
      filed: false,
      reason: "already_suggested",
    });
    expect(await db.select().from(companyDomainSuggestion)).toHaveLength(1);
  });

  it.each([
    ["gmail.com", "shared"],
    ["greenhouse.io", "shared"],
    ["us.greenhouse-mail.io", "shared"],
    ["someone.github.io", "shared"],
    ["co.uk", "shared"],
    ["exаmple.com", "invalid"], // a Cyrillic а
    ["not a domain", "invalid"],
    ["com", "invalid"],
  ])("never offers %s (%s)", async (domain, reason) => {
    expect(await suggest(domain)).toEqual({ filed: false, reason });
    expect(await mailOnes()).toEqual([]);
  });

  it("never offers a domain the company holds, or a name under it", async () => {
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "acme-example.com",
      action: "add",
    });
    expect(await suggest("acme-example.com")).toEqual({ filed: false, reason: "held" });
    expect(await suggest("mail.acme-example.com")).toEqual({ filed: false, reason: "held" });
  });

  it("never offers a domain another company holds, or one above or below it", async () => {
    const other = await otherApplication();
    await setCompanyDomain(db, {
      candidateId,
      companyId: other.companyId,
      domain: "globex.com",
      action: "add",
    });
    expect(await suggest("globex.com")).toEqual({ filed: false, reason: "claimed" });
    expect(await suggest("mail.globex.com")).toEqual({ filed: false, reason: "claimed" });
  });

  it("never offers again a domain the company held before, or one Paul said no to", async () => {
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "old-example.com",
      action: "add",
    });
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "old-example.com",
      action: "remove",
    });
    expect(await suggest("old-example.com")).toEqual({ filed: false, reason: "closed" });

    await suggest("acme-example.com");
    await answerDomainSuggestion(db, {
      candidateId,
      companyId,
      domain: "acme-example.com",
      answer: "no",
    });
    const other = await otherApplication("Initech");
    // The No was for Example Corp: another company may still be offered it.
    expect(await suggest("acme-example.com", other.applicationId)).toEqual({ filed: true });
    expect(await suggest("acme-example.com")).toEqual({ filed: false, reason: "closed" });
    expect((await mailOnes()).map((s) => s.company)).toEqual(["Initech"]);
  });

  it("files nothing for an application that isn't the candidate's", async () => {
    const stranger = await seedApplication(db, "submitted");
    expect(await suggest("acme-example.com", stranger.applicationId)).toEqual({
      filed: false,
      reason: "unknown_application",
    });
  });

  it("refuses an update or delete of a stored row", async () => {
    await suggest("acme-example.com");
    expect(
      await sqlState(
        db.execute(sql`update company_domain_suggestion set domain = 'x.example.org'`),
      ),
    ).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`delete from company_domain_suggestion`))).toBe(
      RESTRICT_VIOLATION,
    );
  });
});

describe("readDomainSuggestions", () => {
  it("offers a job's own site when its host's label is the company's name", async () => {
    expect(await readDomainSuggestions(db, candidateId)).toEqual([
      { companyId, company: "Example Corp", domain: "example.com", source: "site" },
    ]);
  });

  it("never offers a job site's or vendor's host as a company's site", async () => {
    await otherApplication("Globex", "https://careers-globex.icims.com/jobs/1");
    await otherApplication("Initech", "https://jobs.lever.co/initech/1");
    expect((await readDomainSuggestions(db, candidateId)).map((s) => s.domain)).toEqual([
      "example.com",
    ]);
  });

  it("offers nothing for a closed application's job", async () => {
    await db
      .update(application)
      .set({ status: "rejected" })
      .where(eq(application.id, applicationId));
    expect(await readDomainSuggestions(db, candidateId)).toEqual([]);
  });

  it("lists the mail ones first, newest first, then the site ones", async () => {
    await suggest("one-example.com");
    await suggest("two-example.com");
    expect((await readDomainSuggestions(db, candidateId)).map((s) => s.domain)).toEqual([
      "two-example.com",
      "one-example.com",
      "example.com",
    ]);
  });
});

describe("answerDomainSuggestion", () => {
  it("adds the domain as Paul's own on Yes, and the suggestion is gone", async () => {
    await suggest("acme-example.com");
    expect(
      await answerDomainSuggestion(db, {
        candidateId,
        companyId,
        domain: "acme-example.com",
        answer: "yes",
      }),
    ).toEqual({ ok: true });
    const held = await readCompanyDomains(db, candidateId);
    expect(held.find((c) => c.companyId === companyId)?.domains).toEqual(["acme-example.com"]);
    expect(await mailOnes()).toEqual([]);
  });

  it("adds a site suggestion on Yes", async () => {
    await answerDomainSuggestion(db, {
      candidateId,
      companyId,
      domain: "example.com",
      answer: "yes",
    });
    const held = await readCompanyDomains(db, candidateId);
    expect(held.find((c) => c.companyId === companyId)?.domains).toEqual(["example.com"]);
  });

  it("hides a suggestion for good on No, with an event that names no domain", async () => {
    await answerDomainSuggestion(db, {
      candidateId,
      companyId,
      domain: "example.com",
      answer: "no",
    });
    expect(await readDomainSuggestions(db, candidateId)).toEqual([]);
    const events = await db
      .select({ payload: domainEvent.payload, actor: domainEvent.actor })
      .from(domainEvent)
      .where(eq(domainEvent.type, "company.domain_suggestion_dismissed"));
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe("user");
    expect(JSON.stringify(events)).not.toContain("example.com");
    expect((await readCompanyDomains(db, candidateId))[0]?.domains).toEqual([]);
  });

  it("refuses a domain that isn't an open suggestion, adding nothing", async () => {
    for (const answer of ["yes", "no"] as const) {
      expect(
        await answerDomainSuggestion(db, {
          candidateId,
          companyId,
          domain: "anything-paul-never-saw.com",
          answer,
        }),
      ).toEqual({ ok: false, error: { kind: "NotSuggested" } });
    }
    expect((await readCompanyDomains(db, candidateId))[0]?.domains).toEqual([]);
    expect(await db.select().from(companyDomainSuggestion)).toEqual([]);
  });

  it("refuses an open suggestion for another company than its own", async () => {
    const other = await otherApplication();
    expect(
      await answerDomainSuggestion(db, {
        candidateId,
        companyId: other.companyId,
        domain: "example.com",
        answer: "yes",
      }),
    ).toEqual({ ok: false, error: { kind: "NotSuggested" } });
  });
});

describe("siteNameKeys and siteDomainOf", () => {
  it("reads a company's name as its site would spell it", () => {
    expect(siteNameKeys("Globex Inc")).toEqual(["globexinc", "globex"]);
    expect(siteNameKeys("Initech")).toEqual(["initech"]);
    expect(siteNameKeys("A.B.")).toEqual([]);
  });

  it("gives an https host's registrable domain, and nothing for anything else", () => {
    expect(siteDomainOf("https://careers.globex.com/jobs")).toBe("globex.com");
    expect(siteDomainOf("https://jobs.acme.co.uk/1")).toBe("acme.co.uk");
    expect(siteDomainOf("http://globex.com/")).toBeNull();
    expect(siteDomainOf("https://globex.com:8443/")).toBeNull();
    expect(siteDomainOf("https://10.0.0.1/")).toBeNull();
    expect(siteDomainOf("not a url")).toBeNull();
  });
});
