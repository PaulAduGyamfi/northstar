import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { networkContact, networkImport } from "./network-schema.js";
import {
  forgetNetwork,
  type NetworkPersonInput,
  readNetworkLists,
  readPeopleAtCompanies,
  readPeopleAtJob,
  setNetworkImport,
} from "./network-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// The people Paul knows (NS-531, ADR-0082). Invented people at invented companies only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  jobId = seeded.jobId;
});

afterEach(async () => {
  await close();
});

const person = (over: Partial<NetworkPersonInput> & { firstName: string }): NetworkPersonInput => ({
  lastName: "Quill",
  company: "Example Corp",
  companyKey: "example",
  title: "Engineer",
  connectedOn: "2021-03-15",
  emailDomain: null,
  ...over,
});

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const importLinkedin = (people: NetworkPersonInput[], sha = SHA_A) =>
  setNetworkImport(db, { candidateId, kind: "linkedin", sha256: sha, skipped: 2, people });

const events = () =>
  db
    .select({ type: domainEvent.type, payload: domainEvent.payload, reason: domainEvent.reason })
    .from(domainEvent)
    .where(sql`${domainEvent.type} like 'network.%'`);

describe("setNetworkImport (NS-531)", () => {
  it("stores a list and records counts only in the feed", async () => {
    const result = await importLinkedin([
      person({ firstName: "Ada" }),
      person({ firstName: "Bo" }),
    ]);
    expect([result, await events()]).toEqual([
      { status: "imported", people: 2 },
      [
        {
          type: "network.imported",
          payload: { kind: "linkedin", people: 2, skipped: 2 },
          reason: "Imported 2 people you know",
        },
      ],
    ]);
  });

  it("changes nothing when the same file is imported again", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    const again = await importLinkedin([person({ firstName: "Ada" })]);
    const rows = await db.select().from(networkContact);
    expect([again.status, rows.length, (await events()).length]).toEqual(["unchanged", 1, 1]);
  });

  it("replaces only the same kind's list with a new file", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    await setNetworkImport(db, {
      candidateId,
      kind: "contacts",
      sha256: SHA_A,
      skipped: 0,
      people: [person({ firstName: "Cy", connectedOn: null })],
    });
    await importLinkedin([person({ firstName: "Bo" })], SHA_B);
    const names = (await db.select({ n: networkContact.firstName }).from(networkContact))
      .map((r) => r.n)
      .sort();
    expect(names).toEqual(["Bo", "Cy"]);
  });

  it("stores people in batches past one insert's size", async () => {
    const many = Array.from({ length: 2_500 }, (_, i) => person({ firstName: `P${i}` }));
    await importLinkedin(many);
    const [lists] = await readNetworkLists(db, candidateId);
    expect(lists?.people).toBe(2_500);
  });
});

describe("the tables' guards (NS-531)", () => {
  it("refuses any update, so a person is never rewritten in place", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    expect(await sqlState(db.update(networkContact).set({ title: "CTO" }))).toBe("23001");
  });

  it("refuses to truncate, so nothing is forgotten without its feed line", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    expect(await sqlState(db.execute(sql`TRUNCATE network_import CASCADE`))).toBe("23001");
  });

  it("refuses a person with nothing to match them by", async () => {
    const write = importLinkedin([
      person({ firstName: "Ada", companyKey: null, emailDomain: null }),
    ]);
    expect(await sqlState(write)).toBe("23514");
  });
});

describe("forgetNetwork (NS-531)", () => {
  it("forgets one person: the row is gone and the feed says one", async () => {
    await importLinkedin([person({ firstName: "Ada" }), person({ firstName: "Bo" })]);
    const [ada] = await db.select().from(networkContact).where(eq(networkContact.firstName, "Ada"));
    const forgotten = await forgetNetwork(db, candidateId, {
      scope: "one",
      contactId: ada?.id ?? "",
    });
    const left = (await db.select().from(networkContact)).map((r) => r.firstName);
    expect([forgotten, left, (await events()).at(-1)?.payload]).toEqual([
      1,
      ["Bo"],
      { scope: "one", count: 1 },
    ]);
  });

  it("forgets one list with everyone in it, and keeps the other", async () => {
    await importLinkedin([person({ firstName: "Ada" }), person({ firstName: "Bo" })]);
    await setNetworkImport(db, {
      candidateId,
      kind: "contacts",
      sha256: SHA_B,
      skipped: 0,
      people: [person({ firstName: "Cy" })],
    });
    const forgotten = await forgetNetwork(db, candidateId, { scope: "list", kind: "linkedin" });
    const kinds = (await db.select({ k: networkImport.kind }).from(networkImport)).map((r) => r.k);
    expect([forgotten, kinds, (await db.select().from(networkContact)).length]).toEqual([
      2,
      ["contacts"],
      1,
    ]);
  });

  it("forgets everyone", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    const forgotten = await forgetNetwork(db, candidateId, { scope: "all" });
    const left = [
      (await db.select().from(networkImport)).length,
      (await db.select().from(networkContact)).length,
    ];
    expect([forgotten, left]).toEqual([1, [0, 0]]);
  });

  it("keeps a forgotten person forgotten when the same file is added again", async () => {
    await importLinkedin([person({ firstName: "Ada" }), person({ firstName: "Bo" })]);
    const [ada] = await db.select().from(networkContact).where(eq(networkContact.firstName, "Ada"));
    await forgetNetwork(db, candidateId, { scope: "one", contactId: ada?.id ?? "" });
    const again = await importLinkedin([person({ firstName: "Ada" }), person({ firstName: "Bo" })]);
    const left = (await db.select().from(networkContact)).map((r) => r.firstName);
    expect([again.status, left]).toEqual(["unchanged", ["Bo"]]);
  });

  it("records nothing when there was nobody to forget", async () => {
    const forgotten = await forgetNetwork(db, candidateId, { scope: "all" });
    expect([forgotten, (await events()).length]).toEqual([0, 0]);
  });

  it("never forgets another candidate's person", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    const [ada] = await db.select().from(networkContact);
    const other = await seedApplication(db, "queued");
    const forgotten = await forgetNetwork(db, CandidateId.parse(other.candidateId), {
      scope: "one",
      contactId: ada?.id ?? "",
    });
    expect([forgotten, (await db.select().from(networkContact)).length]).toEqual([0, 1]);
  });
});

describe("readPeopleAtJob (NS-531)", () => {
  it("finds people by the company's key and by a domain Paul saved for it", async () => {
    await setCompanyDomain(db, { candidateId, companyId, domain: "example.com", action: "add" });
    await importLinkedin([
      person({ firstName: "Ada" }),
      person({
        firstName: "Bo",
        company: "Example Labs",
        companyKey: "example labs",
        emailDomain: "example.com",
      }),
      person({ firstName: "Cy", company: "Globex", companyKey: "globex" }),
    ]);
    const found = await readPeopleAtJob(db, {
      candidateId,
      jobId,
      companyKey: "example",
      limit: 10,
    });
    expect([found.people.map((p) => p.firstName), found.total]).toEqual([["Ada", "Bo"], 2]);
  });

  it("no longer matches a domain Paul removed", async () => {
    await setCompanyDomain(db, { candidateId, companyId, domain: "example.com", action: "add" });
    await setCompanyDomain(db, { candidateId, companyId, domain: "example.com", action: "remove" });
    await importLinkedin([
      person({ firstName: "Bo", companyKey: "labs", emailDomain: "example.com" }),
    ]);
    const found = await readPeopleAtJob(db, {
      candidateId,
      jobId,
      companyKey: "example",
      limit: 10,
    });
    expect(found.total).toBe(0);
  });

  it("gives at most the limit, with the total", async () => {
    await importLinkedin(["Ada", "Bo", "Cy"].map((firstName) => person({ firstName })));
    const found = await readPeopleAtJob(db, {
      candidateId,
      jobId,
      companyKey: "example",
      limit: 2,
    });
    expect([found.people.length, found.total]).toEqual([2, 3]);
  });

  it("finds nobody for another candidate's job", async () => {
    await importLinkedin([person({ firstName: "Ada" })]);
    const other = await seedApplication(db, "queued");
    const found = await readPeopleAtJob(db, {
      candidateId,
      jobId: other.jobId,
      companyKey: "example",
      limit: 10,
    });
    expect(found).toEqual({ people: [], total: 0 });
  });
});

describe("readPeopleAtCompanies (NS-531)", () => {
  it("finds people at any of the given companies, with how Paul knows them", async () => {
    await importLinkedin([
      person({ firstName: "Ada", company: "Initech", companyKey: "initech" }),
      person({ firstName: "Bo" }),
    ]);
    const found = await readPeopleAtCompanies(db, { candidateId, keys: ["initech"], limit: 10 });
    expect(found.people).toEqual([
      expect.objectContaining({
        firstName: "Ada",
        company: "Initech",
        connectedOn: "2021-03-15",
        kind: "linkedin",
      }),
    ]);
  });
});
