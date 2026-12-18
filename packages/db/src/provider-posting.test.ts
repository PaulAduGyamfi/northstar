import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { type JobFields, saveIngestedJob } from "./job-write.js";
import {
  isJobPostingClosed,
  isPostingClosed,
  readClosedJobIds,
  withdrawClosedApplications,
} from "./liveness-write.js";
import { providerPostingRemoval } from "./provider-posting-schema.js";
import {
  deleteByExternalProviderId,
  PROVIDER_RETENTION_DAYS,
  pruneExpiredProviderPostings,
  readProviderRemovals,
} from "./provider-posting-write.js";
import { application, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Provider postings (NS-515): provenance, takedowns and pruning. Synthetic postings only.

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const RESTRICT_VIOLATION = "23001";
const DAY = 24 * 60 * 60 * 1000;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let seededJobId: string;
let seededApplicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  seededJobId = seeded.jobId;
  seededApplicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const fields = (over: Partial<JobFields> = {}): JobFields => ({
  title: "Platform Engineer",
  company: "Example Provider Co",
  location: null,
  remote: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  seniority: null,
  requirements: ["Run services", "Contact jane@example.com"],
  niceToHaves: ["Postgres"],
  applyUrl: null,
  ats: null,
  description: "Reach the hiring manager at jane@example.com.",
  postedAt: null,
  ...over,
});

// Saves one provider posting as a new job; returns its id.
async function saveProviderJob(postingId: string, firstSeenAt?: Date): Promise<string> {
  const saved = await saveIngestedJob(db, {
    candidateId,
    fields: fields(),
    source: {
      url: `https://careers.example.com/jobs/${postingId}`,
      method: "provider",
      ats: null,
      atsPostingId: null,
      provider: "fantastic_jobs",
      providerPostingId: postingId,
    },
    mergeInto: null,
    ...(firstSeenAt ? { firstSeenAt } : {}),
  });
  return saved.jobId;
}

// An employer's own board source on an existing job (as a board poll stores one).
async function addBoardSource(jobId: string, postingId: string, fetchedAt?: Date): Promise<void> {
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    ...(fetchedAt ? { fetchedAt } : {}),
    url: `https://boards.greenhouse.io/examplecorp/jobs/${postingId}`,
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: postingId,
  });
}

const notice = (providerPostingId: string, reason: "objection" | "personal_data") => ({
  candidateId,
  provider: "fantastic_jobs" as const,
  providerPostingId,
  reason,
});

const old = () => new Date(Date.now() - (PROVIDER_RETENTION_DAYS + 1) * DAY);

describe("provider provenance", () => {
  it("stores the provider and its posting id on the job source", async () => {
    const jobId = await saveProviderJob("fj-1001");
    const [source] = await db
      .select({
        method: jobSource.method,
        provider: jobSource.provider,
        providerPostingId: jobSource.providerPostingId,
      })
      .from(jobSource)
      .where(eq(jobSource.jobId, jobId));
    expect(source).toEqual({
      method: "provider",
      provider: "fantastic_jobs",
      providerPostingId: "fj-1001",
    });
  });

  it("treats the same provider posting at a new URL as the same source", async () => {
    const first = await saveProviderJob("fj-1002");
    const again = await saveIngestedJob(db, {
      candidateId,
      fields: fields(),
      source: {
        url: "https://careers.example.com/moved/fj-1002",
        method: "provider",
        ats: null,
        atsPostingId: null,
        provider: "fantastic_jobs",
        providerPostingId: "fj-1002",
      },
      mergeInto: null,
    });
    expect(again).toEqual({ status: "unchanged", jobId: first });
  });

  // Each row breaks one CHECK on job_source.
  const refused: [string, Partial<typeof jobSource.$inferInsert>][] = [
    ["a provider without its posting id", { method: "provider", provider: "fantastic_jobs" }],
    ["a posting id without its provider", { method: "provider", providerPostingId: "fj-2" }],
    ["method provider with neither", { method: "provider" }],
    [
      "a provider pair on another method",
      { method: "jsonld", provider: "fantastic_jobs", providerPostingId: "fj-3" },
    ],
    [
      "an unknown provider",
      { method: "provider", provider: "another_provider", providerPostingId: "fj-4" },
    ],
    [
      "a posting id outside the shape",
      { method: "provider", provider: "fantastic_jobs", providerPostingId: "has space" },
    ],
  ];
  it.each(refused)("refuses %s", async (_name, values) => {
    expect(
      await sqlState(
        db.insert(jobSource).values({
          candidateId,
          jobId: seededJobId,
          url: `https://careers.example.com/${Math.random()}`,
          method: "provider",
          ats: null,
          atsPostingId: null,
          ...values,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("refuses a second source for the same provider posting", async () => {
    await saveProviderJob("fj-1003");
    expect(
      await sqlState(
        db.insert(jobSource).values({
          candidateId,
          jobId: seededJobId,
          url: "https://careers.example.com/other",
          method: "provider",
          ats: null,
          atsPostingId: null,
          provider: "fantastic_jobs",
          providerPostingId: "fj-1003",
        }),
      ),
    ).toBe(UNIQUE_VIOLATION);
  });
});

describe("deleteByExternalProviderId", () => {
  it("hides a provider-only job on an objection", async () => {
    const jobId = await saveProviderJob("fj-2001");
    expect(await deleteByExternalProviderId(db, notice("fj-2001", "objection"))).toEqual({
      status: "removed",
      jobId,
      erased: false,
    });
    expect([
      await isJobPostingClosed(db, candidateId, jobId),
      (await readClosedJobIds(db, candidateId)).has(jobId),
    ]).toEqual([true, true]);
  });

  it("keeps the job's text on an objection", async () => {
    const jobId = await saveProviderJob("fj-2002");
    await deleteByExternalProviderId(db, notice("fj-2002", "objection"));
    const [kept] = await db.select({ d: job.description }).from(job).where(eq(job.id, jobId));
    expect(kept?.d).toBe("Reach the hiring manager at jane@example.com.");
  });

  it("stores nothing and writes one event when the same notice comes twice", async () => {
    const jobId = await saveProviderJob("fj-2003");
    await deleteByExternalProviderId(db, notice("fj-2003", "objection"));
    expect(await deleteByExternalProviderId(db, notice("fj-2003", "objection"))).toEqual({
      status: "unchanged",
      jobId,
    });
    const events = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.type, "job.provider_removed"),
          eq(domainEvent.aggregate, `job:${jobId}`),
        ),
      );
    expect(events).toEqual([
      { payload: { jobId, removalId: expect.any(String), reason: "objection", erased: false } },
    ]);
  });

  it("erases the job's text on a personal-data notice, keeping its title and company", async () => {
    const jobId = await saveProviderJob("fj-2004");
    expect(await deleteByExternalProviderId(db, notice("fj-2004", "personal_data"))).toEqual({
      status: "removed",
      jobId,
      erased: true,
    });
    const [erased] = await db
      .select({
        title: job.title,
        description: job.description,
        requirements: job.requirements,
        niceToHaves: job.niceToHaves,
      })
      .from(job)
      .where(eq(job.id, jobId));
    expect(erased).toEqual({
      title: "Platform Engineer",
      description: null,
      requirements: [],
      niceToHaves: [],
    });
  });

  it("leaves an application on a taken-down job, its status and its events as they were", async () => {
    const jobId = await saveProviderJob("fj-2005");
    const [app] = await db
      .insert(application)
      .values({ candidateId, jobId, status: "submitted" })
      .returning({ id: application.id });
    const before = (await db.select({ id: domainEvent.id }).from(domainEvent)).map((e) => e.id);
    await deleteByExternalProviderId(db, notice("fj-2005", "personal_data"));
    const [kept] = await db
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, app?.id ?? ""));
    const after = (await db.select({ id: domainEvent.id }).from(domainEvent)).map((e) => e.id);
    expect([kept?.status, before.every((id) => after.includes(id))]).toEqual(["submitted", true]);
  });

  it("never withdraws an unsent application on a taken-down job, nor refuses it at the gateway", async () => {
    const jobId = await saveProviderJob("fj-2006");
    const [app] = await db
      .insert(application)
      .values({ candidateId, jobId, status: "queued" })
      .returning({ id: application.id });
    await deleteByExternalProviderId(db, notice("fj-2006", "objection"));
    const withdrawn = await withdrawClosedApplications(db, candidateId);
    const [kept] = await db
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, app?.id ?? ""));
    expect([
      withdrawn.withdrawn,
      kept?.status,
      await isPostingClosed(db, candidateId, app?.id ?? ""),
    ]).toEqual([0, "queued", false]);
  });

  it("still erases on a personal-data notice that follows an objection", async () => {
    const jobId = await saveProviderJob("fj-2007");
    await deleteByExternalProviderId(db, notice("fj-2007", "objection"));
    expect(await deleteByExternalProviderId(db, notice("fj-2007", "personal_data"))).toEqual({
      status: "removed",
      jobId,
      erased: true,
    });
  });

  it("leaves a job also found on its employer's board open", async () => {
    const jobId = await saveProviderJob("fj-2008");
    await addBoardSource(jobId, "9008");
    await deleteByExternalProviderId(db, notice("fj-2008", "objection"));
    expect([
      await isJobPostingClosed(db, candidateId, jobId),
      (await readClosedJobIds(db, candidateId)).has(jobId),
    ]).toEqual([false, false]);
  });

  it("keeps the employer's text when the provider posting merged into a job found first on its board", async () => {
    const [found] = await db
      .insert(job)
      .values({
        candidateId,
        companyId:
          (await db.select({ c: job.companyId }).from(job).where(eq(job.id, seededJobId)))[0]?.c ??
          null,
        title: "Board Engineer",
        url: "https://boards.greenhouse.io/examplecorp/jobs/9009",
        description: "The employer's own text.",
      })
      .returning({ id: job.id });
    const jobId = found?.id ?? "";
    // Read a minute earlier, so the board's source is the first whatever the clock's resolution.
    await addBoardSource(jobId, "9009", new Date(Date.now() - 60_000));
    await saveIngestedJob(db, {
      candidateId,
      fields: fields(),
      source: {
        url: "https://careers.example.com/jobs/fj-2009",
        method: "provider",
        ats: null,
        atsPostingId: null,
        provider: "fantastic_jobs",
        providerPostingId: "fj-2009",
      },
      mergeInto: jobId,
    });
    expect(await deleteByExternalProviderId(db, notice("fj-2009", "personal_data"))).toEqual({
      status: "removed",
      jobId,
      erased: false,
    });
    const [kept] = await db.select({ d: job.description }).from(job).where(eq(job.id, jobId));
    expect(kept?.d).toBe("The employer's own text.");
  });

  it("finds nothing for another candidate's provider posting", async () => {
    await saveProviderJob("fj-2010");
    const other = await seedApplication(db, "queued");
    expect(
      await deleteByExternalProviderId(db, {
        ...notice("fj-2010", "objection"),
        candidateId: CandidateId.parse(other.candidateId),
      }),
    ).toEqual({ status: "not_found" });
  });

  it("finds nothing for a posting id no source carries", async () => {
    expect(await deleteByExternalProviderId(db, notice("fj-missing", "objection"))).toEqual({
      status: "not_found",
    });
  });

  it("refuses an update to a removal", async () => {
    await saveProviderJob("fj-2011");
    await deleteByExternalProviderId(db, notice("fj-2011", "objection"));
    expect(await sqlState(db.update(providerPostingRemoval).set({ reason: "expired" }))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it("refuses a delete of a removal", async () => {
    await saveProviderJob("fj-2012");
    await deleteByExternalProviderId(db, notice("fj-2012", "objection"));
    expect(await sqlState(db.delete(providerPostingRemoval))).toBe(RESTRICT_VIOLATION);
  });
});

describe("pruneExpiredProviderPostings", () => {
  const prune = () => pruneExpiredProviderPostings(db, candidateId, new Date());
  const reasons = async (jobId: string) =>
    (await readProviderRemovals(db, candidateId, [jobId])).map((r) => r.reason).sort();

  it("prunes and erases a provider-only, unapplied job first read past the window", async () => {
    const jobId = await saveProviderJob("fj-3001", old());
    expect(await prune()).toEqual({ pruned: 1, failed: 0 });
    const [erased] = await db.select({ d: job.description }).from(job).where(eq(job.id, jobId));
    expect([await reasons(jobId), erased?.d]).toEqual([["expired"], null]);
  });

  it("keeps a job first read inside the window", async () => {
    const jobId = await saveProviderJob("fj-3002", new Date(Date.now() - DAY));
    expect([await prune(), await reasons(jobId)]).toEqual([{ pruned: 0, failed: 0 }, []]);
  });

  it("keeps a job with an application", async () => {
    const jobId = await saveProviderJob("fj-3003", old());
    await db.insert(application).values({ candidateId, jobId, status: "queued" });
    expect([await prune(), await reasons(jobId)]).toEqual([{ pruned: 0, failed: 0 }, []]);
  });

  it("keeps a job also found on its employer's board", async () => {
    const jobId = await saveProviderJob("fj-3004", old());
    await addBoardSource(jobId, "9304");
    expect([await prune(), await reasons(jobId)]).toEqual([{ pruned: 0, failed: 0 }, []]);
  });

  it("still prunes a job taken down for an objection, whose text was kept", async () => {
    const jobId = await saveProviderJob("fj-3005", old());
    await deleteByExternalProviderId(db, notice("fj-3005", "objection"));
    expect([await prune(), await reasons(jobId)]).toEqual([
      { pruned: 1, failed: 0 },
      ["expired", "objection"],
    ]);
  });

  it("prunes nothing on a second pass", async () => {
    await saveProviderJob("fj-3006", old());
    await prune();
    expect(await prune()).toEqual({ pruned: 0, failed: 0 });
  });

  it("leaves the seeded non-provider job's application as it was", async () => {
    await saveProviderJob("fj-3007", old());
    await prune();
    const [seededApp] = await db
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, seededApplicationId));
    expect(seededApp?.status).toBe("queued");
  });
});
