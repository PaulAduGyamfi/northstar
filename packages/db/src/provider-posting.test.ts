import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { type JobFields, saveIngestedJob } from "./job-write.js";
import { isJobPostingClosed, readClosedJobIds } from "./liveness-write.js";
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

describe("provider provenance", () => {
  it("stores the provider and its posting id on the job source", async () => {
    const jobId = await saveProviderJob("fj-1001");
    const [source] = await db.select().from(jobSource).where(eq(jobSource.jobId, jobId));
    expect(source).toMatchObject({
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

  it("refuses half of the provider pair, a provider on another method, and an unknown provider", async () => {
    const base = {
      candidateId,
      jobId: seededJobId,
      ats: null,
      atsPostingId: null,
    };
    expect(
      await sqlState(
        db.insert(jobSource).values({
          ...base,
          url: "https://careers.example.com/a",
          method: "provider",
          provider: "fantastic_jobs",
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.insert(jobSource).values({
          ...base,
          url: "https://careers.example.com/b",
          method: "jsonld",
          provider: "fantastic_jobs",
          providerPostingId: "fj-2",
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.insert(jobSource).values({
          ...base,
          url: "https://careers.example.com/c",
          method: "provider",
          provider: "another_provider",
          providerPostingId: "fj-3",
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.insert(jobSource).values({
          ...base,
          url: "https://careers.example.com/d",
          method: "provider",
          provider: "fantastic_jobs",
          providerPostingId: "has space",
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
  it("hides the job on an objection, keeps its text, and stores nothing on a repeat", async () => {
    const jobId = await saveProviderJob("fj-2001");
    const notice = {
      candidateId,
      provider: "fantastic_jobs" as const,
      providerPostingId: "fj-2001",
      reason: "objection" as const,
    };
    expect(await deleteByExternalProviderId(db, notice)).toEqual({
      status: "removed",
      jobId,
      erased: false,
    });
    expect(await isJobPostingClosed(db, candidateId, jobId)).toBe(true);
    expect((await readClosedJobIds(db, candidateId)).has(jobId)).toBe(true);
    const [kept] = await db.select().from(job).where(eq(job.id, jobId));
    expect(kept?.description).not.toBeNull();

    expect(await deleteByExternalProviderId(db, notice)).toEqual({ status: "unchanged", jobId });
    const events = await db
      .select()
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.type, "job.provider_removed"),
          eq(domainEvent.aggregate, `job:${jobId}`),
        ),
      );
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({
      jobId,
      removalId: expect.any(String),
      reason: "objection",
      erased: false,
    });
  });

  it("erases the text on a personal-data notice and leaves an application and its history whole", async () => {
    const jobId = await saveProviderJob("fj-2002");
    // An application Paul started on this job before the notice came.
    const [app] = await db
      .insert(application)
      .values({ candidateId, jobId, status: "submitted" })
      .returning({ id: application.id });
    const before = await db.select().from(domainEvent);

    const result = await deleteByExternalProviderId(db, {
      candidateId,
      provider: "fantastic_jobs",
      providerPostingId: "fj-2002",
      reason: "personal_data",
    });
    expect(result).toEqual({ status: "removed", jobId, erased: true });

    const [erased] = await db.select().from(job).where(eq(job.id, jobId));
    expect(erased).toMatchObject({ description: null, requirements: [], niceToHaves: [] });
    // Title and company stay, so the application's history still names its job.
    expect(erased?.title).toBe("Platform Engineer");
    expect(erased?.companyId).not.toBeNull();

    const [kept] = await db
      .select()
      .from(application)
      .where(eq(application.id, app?.id ?? ""));
    expect(kept?.status).toBe("submitted");
    const after = await db.select().from(domainEvent);
    for (const e of before) expect(after.map((a) => a.id)).toContain(e.id);
    expect(await db.select().from(jobSource).where(eq(jobSource.jobId, jobId))).toHaveLength(1);
  });

  it("still erases on a personal-data notice that follows an objection", async () => {
    const jobId = await saveProviderJob("fj-2003");
    const notice = {
      candidateId,
      provider: "fantastic_jobs" as const,
      providerPostingId: "fj-2003",
    };
    await deleteByExternalProviderId(db, { ...notice, reason: "objection" });
    expect(await deleteByExternalProviderId(db, { ...notice, reason: "personal_data" })).toEqual({
      status: "removed",
      jobId,
      erased: true,
    });
    expect(
      (await readProviderRemovals(db, candidateId, [jobId])).map((r) => r.reason).sort(),
    ).toEqual(["objection", "personal_data"]);
  });

  it("finds nothing for a posting id no source carries, nor another candidate's", async () => {
    await saveProviderJob("fj-2004");
    const other = await seedApplication(db, "queued");
    expect(
      await deleteByExternalProviderId(db, {
        candidateId: CandidateId.parse(other.candidateId),
        provider: "fantastic_jobs",
        providerPostingId: "fj-2004",
        reason: "objection",
      }),
    ).toEqual({ status: "not_found" });
    expect(
      await deleteByExternalProviderId(db, {
        candidateId,
        provider: "fantastic_jobs",
        providerPostingId: "fj-missing",
        reason: "objection",
      }),
    ).toEqual({ status: "not_found" });
  });

  it("keeps removals append-only", async () => {
    await saveProviderJob("fj-2005");
    await deleteByExternalProviderId(db, {
      candidateId,
      provider: "fantastic_jobs",
      providerPostingId: "fj-2005",
      reason: "objection",
    });
    expect(await sqlState(db.update(providerPostingRemoval).set({ reason: "expired" }))).toBe(
      RESTRICT_VIOLATION,
    );
    expect(await sqlState(db.delete(providerPostingRemoval))).toBe(RESTRICT_VIOLATION);
  });
});

describe("pruneExpiredProviderPostings", () => {
  it("prunes only provider-only, unapplied jobs first read past the window", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - (PROVIDER_RETENTION_DAYS + 1) * DAY);
    const due = await saveProviderJob("fj-3001", old);
    const fresh = await saveProviderJob("fj-3002", new Date(now.getTime() - DAY));
    const applied = await saveProviderJob("fj-3003", old);
    await db.insert(application).values({ candidateId, jobId: applied, status: "queued" });
    const merged = await saveProviderJob("fj-3004", old);
    // The same job also read from its employer's ATS: not provider-only, so kept.
    await db.insert(jobSource).values({
      candidateId,
      jobId: merged,
      url: "https://boards.greenhouse.io/examplecorp/jobs/9001",
      method: "ats_api",
      ats: "greenhouse",
      atsPostingId: "9001",
    });

    expect(await pruneExpiredProviderPostings(db, candidateId, now)).toEqual({
      pruned: 1,
      failed: 0,
    });
    expect(await readProviderRemovals(db, candidateId, [due, fresh, applied, merged])).toEqual([
      { jobId: due, reason: "expired" },
    ]);
    const [erased] = await db.select().from(job).where(eq(job.id, due));
    expect(erased?.description).toBeNull();
    // A second pass finds nothing left.
    expect(await pruneExpiredProviderPostings(db, candidateId, now)).toEqual({
      pruned: 0,
      failed: 0,
    });
    // The seeded non-provider job and its application are untouched.
    const [seededApp] = await db
      .select()
      .from(application)
      .where(eq(application.id, seededApplicationId));
    expect(seededApp?.status).toBe("queued");
  });
});
