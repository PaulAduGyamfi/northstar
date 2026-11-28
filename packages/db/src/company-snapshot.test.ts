import { buildCompanySnapshot, CandidateId, type CompanySnapshot } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setCompanyDomain } from "./company-domain-write.js";
import { companySnapshot } from "./company-snapshot-schema.js";
import {
  readCompanySnapshot,
  readSnapshotJobs,
  saveCompanySnapshot,
} from "./company-snapshot-write.js";
import type { Db } from "./db.js";
import { postingCheck } from "./liveness-schema.js";
import { candidate, company, domainEvent, job } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

// Company snapshot storage (NS-283 slice 2) on PGlite. A synthetic company and postings only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => trace.disable());

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

async function newCandidate(): Promise<CandidateId> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  return CandidateId.parse(c.id);
}

async function newCompany(owner: CandidateId, name = "Acme"): Promise<string> {
  const [c] = await db.insert(company).values({ candidateId: owner, name }).returning();
  if (!c) throw new Error("no company");
  return c.id;
}

async function newJob(fields: {
  title: string;
  description?: string;
  requirements?: string[];
  postedAt?: Date | null;
  status?: "ready" | "draft";
  owner?: CandidateId;
  company?: string;
}): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId: fields.owner ?? candidateId,
      companyId: fields.company ?? companyId,
      title: fields.title,
      url: `https://example.com/jobs/${Math.random().toString(36).slice(2)}`,
      status: fields.status ?? "ready",
      description: fields.description ?? null,
      requirements: fields.requirements ?? [],
      postedAt: fields.postedAt ?? null,
    })
    .returning();
  if (!j) throw new Error("no job");
  return j.id;
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await newCandidate();
  companyId = await newCompany(candidateId);
  exporter.reset();
});
afterEach(() => close());

const ABOUT = "Acme builds scheduling software for clinics.";

async function seedJobs(): Promise<{ older: string; newer: string }> {
  const older = await newJob({
    title: "Backend Engineer",
    description: `${ABOUT} You will write TypeScript.`,
    requirements: ["Postgres experience"],
    postedAt: new Date("2026-11-01T00:00:00Z"),
  });
  const newer = await newJob({
    title: "Platform Engineer",
    description: "Run Kubernetes clusters.",
    requirements: ["TypeScript"],
    postedAt: new Date("2026-11-20T00:00:00Z"),
  });
  return { older, newer };
}

async function built(): Promise<CompanySnapshot> {
  const read = await readSnapshotJobs(db, candidateId, companyId);
  if (!read) throw new Error("no company");
  return buildCompanySnapshot({ company: read.company, jobs: read.jobs });
}

describe("readSnapshotJobs", () => {
  it("gives the company's ready jobs freshest first and leaves out drafts and other companies", async () => {
    const { older, newer } = await seedJobs();
    await newJob({ title: "Draft role", status: "draft" });
    const other = await newCompany(candidateId, "Globex");
    await newJob({ title: "Elsewhere", company: other });
    const read = await readSnapshotJobs(db, candidateId, companyId);
    expect(read?.company).toBe("Acme");
    expect(read?.jobs.map((j) => j.id)).toEqual([newer, older]);
    expect(read?.jobs[1]).toMatchObject({
      title: "Backend Engineer",
      requirements: ["Postgres experience"],
      closed: false,
    });
    expect(read?.jobs[1]?.postedAt).toEqual(new Date("2026-11-01T00:00:00Z"));
  });

  it("marks a job closed only after two closed answers in a row", async () => {
    const { older, newer } = await seedJobs();
    await db.insert(postingCheck).values([
      { candidateId, jobId: older, outcome: "closed" },
      { candidateId, jobId: older, outcome: "closed" },
      { candidateId, jobId: newer, outcome: "closed" },
    ]);
    const read = await readSnapshotJobs(db, candidateId, companyId);
    expect(read?.jobs.find((j) => j.id === older)?.closed).toBe(true);
    expect(read?.jobs.find((j) => j.id === newer)?.closed).toBe(false);
  });

  it("gives nothing for another candidate's company", async () => {
    const stranger = await newCandidate();
    const theirs = await newCompany(stranger, "Initech");
    expect(await readSnapshotJobs(db, candidateId, theirs)).toBeNull();
  });
});

describe("saveCompanySnapshot", () => {
  it("stores a checked snapshot as version 1 with one event carrying ids and counts only", async () => {
    await seedJobs();
    const snapshot = await built();
    const saved = await saveCompanySnapshot(db, { candidateId, companyId, snapshot });
    expect(saved).toMatchObject({ ok: true, value: { stored: true, version: 1 } });
    const stored = await readCompanySnapshot(db, candidateId, companyId);
    expect(stored?.version).toBe(1);
    expect(stored?.about).toEqual(snapshot.about);
    expect(stored?.roles).toEqual(snapshot.roles);
    expect(stored?.stack).toEqual(snapshot.stack);
    expect(stored?.siteUrl).toBeNull();

    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "company.snapshot_saved"));
    expect(events).toHaveLength(1);
    expect(events[0]?.aggregate).toBe(`company:${companyId}`);
    expect(events[0]?.reason).toBe("Updated a company snapshot");
    const payload = JSON.stringify(events[0]?.payload);
    expect(payload).not.toContain("Acme");
    expect(payload).not.toContain("Engineer");
    expect(events[0]?.payload).toMatchObject({ version: 1, about: 1, roles: 2, site: false });
  });

  it("stores nothing when the same snapshot is saved again, and a new version when it changes", async () => {
    await seedJobs();
    const first = await saveCompanySnapshot(db, {
      candidateId,
      companyId,
      snapshot: await built(),
    });
    const again = await saveCompanySnapshot(db, {
      candidateId,
      companyId,
      snapshot: await built(),
    });
    expect(again).toEqual({
      ok: true,
      value: { stored: false, version: 1, snapshotId: first.ok ? first.value.snapshotId : "" },
    });
    // The repeat wrote no second row and no second event.
    expect(await db.select().from(companySnapshot)).toHaveLength(1);
    expect(
      await db.select().from(domainEvent).where(eq(domainEvent.type, "company.snapshot_saved")),
    ).toHaveLength(1);
    await newJob({ title: "Data Engineer", postedAt: new Date("2026-11-25T00:00:00Z") });
    const changed = await saveCompanySnapshot(db, {
      candidateId,
      companyId,
      snapshot: await built(),
    });
    expect(changed).toMatchObject({ ok: true, value: { stored: true, version: 2 } });
    expect((await readCompanySnapshot(db, candidateId, companyId))?.roles[0]?.text).toBe(
      "Data Engineer",
    );
  });

  it("refuses a line the stored jobs don't back, storing nothing", async () => {
    await seedJobs();
    const snapshot = await built();
    const forged: CompanySnapshot = {
      ...snapshot,
      about: [
        { text: "Acme is the best employer on earth.", cites: snapshot.about[0]?.cites ?? [] },
      ],
    };
    const saved = await saveCompanySnapshot(db, { candidateId, companyId, snapshot: forged });
    expect(saved).toEqual({
      ok: false,
      error: {
        kind: "CheckFailed",
        problems: [{ section: "about", index: 0, reason: "not_verbatim" }],
      },
    });
    expect(await readCompanySnapshot(db, candidateId, companyId)).toBeNull();
  });

  it("refuses a role whose job closed since the snapshot was built", async () => {
    const { older } = await seedJobs();
    const snapshot = await built();
    await db.insert(postingCheck).values([
      { candidateId, jobId: older, outcome: "closed" },
      { candidateId, jobId: older, outcome: "closed" },
    ]);
    const saved = await saveCompanySnapshot(db, { candidateId, companyId, snapshot });
    expect(saved).toEqual({
      ok: false,
      error: {
        kind: "CheckFailed",
        problems: [{ section: "roles", index: 1, reason: "closed_job" }],
      },
    });
  });

  it("refuses a line citing an atom or story", async () => {
    await seedJobs();
    const snapshot = await built();
    const withAtom: CompanySnapshot = {
      ...snapshot,
      stack: [{ text: "TypeScript", cites: [{ source: "atom", id: "a1" }] }],
    };
    expect(await saveCompanySnapshot(db, { candidateId, companyId, snapshot: withAtom })).toEqual({
      ok: false,
      error: { kind: "InvalidCitation" },
    });
  });

  it("refuses a snapshot of another company's name, or another candidate's company", async () => {
    await seedJobs();
    const snapshot = { ...(await built()), company: "Globex" };
    expect(await saveCompanySnapshot(db, { candidateId, companyId, snapshot })).toEqual({
      ok: false,
      error: { kind: "CompanyMismatch" },
    });
    const stranger = await newCandidate();
    expect(
      await saveCompanySnapshot(db, { candidateId: stranger, companyId, snapshot: await built() }),
    ).toEqual({ ok: false, error: { kind: "UnknownCompany" } });
  });

  it("stores the site page's URL and text hash only when the page is on a domain Paul entered", async () => {
    await seedJobs();
    const read = await readSnapshotJobs(db, candidateId, companyId);
    if (!read) throw new Error("no company");
    const site = {
      url: "https://www.acme.example.com/",
      text: "Acme makes clinics run on time. Contact us.",
    };
    const snapshot = buildCompanySnapshot({ company: "Acme", jobs: read.jobs, sites: [site] });
    expect(snapshot.about[0]?.cites).toEqual([{ source: "site", id: site.url }]);

    // No domain entered yet: the page can't be the company's.
    expect(await saveCompanySnapshot(db, { candidateId, companyId, snapshot, site })).toEqual({
      ok: false,
      error: { kind: "SiteNotAllowed" },
    });
    const added = await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "acme.example.com",
      action: "add",
    });
    expect(added.ok).toBe(true);
    // A page elsewhere is still refused.
    const elsewhere = { ...site, url: "https://acme.example.org/" };
    expect(
      await saveCompanySnapshot(db, { candidateId, companyId, snapshot, site: elsewhere }),
    ).toEqual({ ok: false, error: { kind: "SiteNotAllowed" } });

    const saved = await saveCompanySnapshot(db, { candidateId, companyId, snapshot, site });
    expect(saved).toMatchObject({ ok: true, value: { stored: true, version: 1 } });
    const stored = await readCompanySnapshot(db, candidateId, companyId);
    expect(stored?.siteUrl).toBe(site.url);
    expect(stored?.siteTextSha256).toMatch(/^[0-9a-f]{64}$/);
    // The page text itself is never stored.
    const raw = (await db.execute(
      sql`select row_to_json(company_snapshot)::text as row from company_snapshot`,
    )) as unknown as { rows: { row: string }[] };
    expect(raw.rows[0]?.row).not.toContain("Contact us");

    // The same lines from a page whose other text changed store nothing.
    const reread = { ...site, text: "Acme makes clinics run on time. Updated today." };
    expect(
      await saveCompanySnapshot(db, { candidateId, companyId, snapshot, site: reread }),
    ).toMatchObject({ ok: true, value: { stored: false, version: 1 } });
  });

  it("leaves out the site fields when no line quotes the page", async () => {
    await seedJobs();
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "acme.example.com",
      action: "add",
    });
    const site = { url: "https://acme.example.com/", text: "Welcome. Nothing to quote here." };
    const saved = await saveCompanySnapshot(db, {
      candidateId,
      companyId,
      snapshot: await built(),
      site,
    });
    expect(saved).toMatchObject({ ok: true, value: { stored: true, version: 1 } });
    const stored = await readCompanySnapshot(db, candidateId, companyId);
    expect([stored?.siteUrl, stored?.siteTextSha256]).toEqual([null, null]);
  });

  it("refuses a site citation when no site page is given", async () => {
    await seedJobs();
    const read = await readSnapshotJobs(db, candidateId, companyId);
    if (!read) throw new Error("no company");
    const site = { url: "https://acme.example.com/", text: "Acme makes clinics run on time." };
    const snapshot = buildCompanySnapshot({ company: "Acme", jobs: read.jobs, sites: [site] });
    const saved = await saveCompanySnapshot(db, { candidateId, companyId, snapshot });
    expect(saved).toMatchObject({
      ok: false,
      error: { kind: "CheckFailed", problems: [{ section: "about", reason: "unknown_source" }] },
    });
  });
});

describe("company_snapshot table", () => {
  it("refuses updates and deletes", async () => {
    await seedJobs();
    await saveCompanySnapshot(db, { candidateId, companyId, snapshot: await built() });
    expect(await sqlState(db.update(companySnapshot).set({ version: 9 }))).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.delete(companySnapshot))).toBe(RESTRICT_VIOLATION);
  });

  it("refuses a site URL without its text hash and a section over its maximum", async () => {
    const base = {
      candidateId,
      companyId,
      version: 1,
      about: [],
      roles: [],
      stack: [],
      contentSha256: "0".repeat(64),
    };
    expect(
      await sqlState(
        db.insert(companySnapshot).values({ ...base, siteUrl: "https://acme.example.com/" }),
      ),
    ).toBe(CHECK_VIOLATION);
    const three = [1, 2, 3].map((n) => ({ text: `Acme ${n}`, cites: [] }));
    expect(await sqlState(db.insert(companySnapshot).values({ ...base, about: three }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it("keeps the company the candidate's own", async () => {
    const stranger = await newCandidate();
    expect(
      await sqlState(
        db.insert(companySnapshot).values({
          candidateId: stranger,
          companyId,
          version: 1,
          about: [],
          roles: [],
          stack: [],
          contentSha256: "0".repeat(64),
        }),
      ),
    ).toBe("23503");
  });
});
