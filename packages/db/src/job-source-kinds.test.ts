import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { employerSourceJobs, type JobFields, saveIngestedJob } from "./job-write.js";
import { isJobPostingClosed, readJobsToCheck } from "./liveness-write.js";
import {
  deleteByExternalProviderId,
  PROVIDER_RETENTION_DAYS,
  pruneExpiredProviderPostings,
} from "./provider-posting-write.js";
import { domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, seedApplication, sqlState, withTriggersOff } from "./test/pglite.js";

// A board's source joining a job a job-data provider gave first (NS-528). Synthetic postings only.

const UNIQUE_VIOLATION = "23505";
const DAY = 24 * 60 * 60 * 1000;
const URL = "https://boards.greenhouse.io/examplecorp/jobs/7001";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});

afterEach(async () => {
  await close();
});

const fields: JobFields = {
  title: "Platform Engineer",
  company: "Example Provider Co",
  location: null,
  remote: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  seniority: null,
  requirements: [],
  niceToHaves: [],
  applyUrl: null,
  ats: null,
  description: "Run services.",
  postedAt: null,
};

const providerSource = (url = URL) => ({
  url,
  method: "provider" as const,
  ats: null,
  atsPostingId: null,
  provider: "fantastic_jobs" as const,
  providerPostingId: "fj-7001",
});

const boardSource = (url = URL) => ({
  url,
  method: "ats_api" as const,
  ats: "greenhouse" as const,
  atsPostingId: "7001",
});

// The provider's posting first, a month and more ago; returns its job id.
async function providerFirst(): Promise<string> {
  const saved = await saveIngestedJob(db, {
    candidateId,
    fields,
    source: providerSource(),
    mergeInto: null,
    firstSeenAt: new Date(Date.now() - (PROVIDER_RETENTION_DAYS + 1) * DAY),
  });
  // Read a minute earlier, so the provider's source stays the job's first whatever the clock's
  // resolution (a same-instant tie would fall back to the random id). Setup only, triggers off.
  await withTriggersOff(db, () =>
    db
      .update(jobSource)
      .set({ fetchedAt: new Date(Date.now() - 60_000) })
      .where(eq(jobSource.jobId, saved.jobId)),
  );
  return saved.jobId;
}

// The board poll's save of the same posting, as storeExtraction makes it.
const boardSave = () =>
  saveIngestedJob(db, { candidateId, fields, source: boardSource(), mergeInto: null });

describe("a board poll after the provider (NS-528)", () => {
  it("adds the board's source to the provider's job and answers merged", async () => {
    const jobId = await providerFirst();
    expect(await boardSave()).toEqual({ status: "merged", jobId });
  });

  it("stores the board's source beside the provider's on that job", async () => {
    const jobId = await providerFirst();
    await boardSave();
    const methods = (
      await db
        .select({ method: jobSource.method })
        .from(jobSource)
        .where(eq(jobSource.jobId, jobId))
    ).map((s) => s.method);
    expect(methods.sort()).toEqual(["ats_api", "provider"]);
  });

  it("writes one job.merged event with the method and source count", async () => {
    const jobId = await providerFirst();
    await boardSave();
    const events = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(and(eq(domainEvent.type, "job.merged"), eq(domainEvent.aggregate, `job:${jobId}`)));
    expect(events).toEqual([{ payload: { method: "ats_api", sources: 2 } }]);
  });

  it("joins the job the caller named, not the provider's, when the caller names one", async () => {
    await providerFirst();
    const [other] = await db
      .insert(job)
      .values({ candidateId, url: "https://jobs.example.com/other", status: "draft" })
      .returning({ id: job.id });
    const otherId = other?.id ?? "";
    expect(
      await saveIngestedJob(db, { candidateId, fields, source: boardSource(), mergeInto: otherId }),
    ).toEqual({ status: "merged", jobId: otherId });
  });

  it("stores nothing when the board reads the same posting again", async () => {
    const jobId = await providerFirst();
    await boardSave();
    expect(await boardSave()).toEqual({ status: "unchanged", jobId });
  });

  it("lets the liveness check read the job once the board's source joined", async () => {
    const jobId = await providerFirst();
    await boardSave();
    const due = await readJobsToCheck(db, candidateId, {
      checkedBefore: new Date(Date.now() + DAY),
      closedCheckedBefore: new Date(0),
      closedSince: new Date(0),
      limit: 50,
    });
    expect(due).toEqual([{ jobId, ats: "greenhouse", url: URL }]);
  });

  it("never prunes the job once the board's source joined", async () => {
    await providerFirst();
    await boardSave();
    expect(await pruneExpiredProviderPostings(db, candidateId)).toEqual({ pruned: 0, failed: 0 });
  });

  it("keeps the job open after a takedown once the board's source joined", async () => {
    const jobId = await providerFirst();
    await boardSave();
    await deleteByExternalProviderId(db, {
      candidateId,
      provider: "fantastic_jobs",
      providerPostingId: "fj-7001",
      reason: "objection",
    });
    expect(await isJobPostingClosed(db, candidateId, jobId)).toBe(false);
  });

  it("still erases the provider's text on a personal-data notice once the board's source joined", async () => {
    const jobId = await providerFirst();
    await boardSave();
    expect(
      await deleteByExternalProviderId(db, {
        candidateId,
        provider: "fantastic_jobs",
        providerPostingId: "fj-7001",
        reason: "personal_data",
      }),
    ).toEqual({ status: "removed", jobId, erased: true });
  });

  it("gives the board's posting a job of its own when the board names another role", async () => {
    const providerJob = await providerFirst();
    const saved = await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, title: "Staff Data Engineer" },
      source: boardSource(),
      mergeInto: null,
    });
    expect([saved.status, saved.jobId === providerJob]).toEqual(["created", false]);
  });

  it("matches the role whatever the case and spacing of its title and company", async () => {
    const jobId = await providerFirst();
    expect(
      await saveIngestedJob(db, {
        candidateId,
        fields: { ...fields, title: " platform  ENGINEER", company: "example provider co " },
        source: boardSource(),
        mergeInto: null,
      }),
    ).toEqual({ status: "merged", jobId });
  });

  it("gives one employer hit for a job holding both sources", async () => {
    const jobId = await providerFirst();
    await boardSave();
    const hits = await employerSourceJobs(db, candidateId, boardSource());
    expect(hits.map((h) => h.jobId)).toEqual([jobId]);
  });
});

describe("a provider posting after the board (NS-528)", () => {
  it("stores nothing for a URL the board's source holds", async () => {
    const { jobId } = await boardSave();
    expect(
      await saveIngestedJob(db, { candidateId, fields, source: providerSource(), mergeInto: null }),
    ).toEqual({ status: "unchanged", jobId });
  });
});

describe("URL uniqueness per kind (NS-528)", () => {
  it("refuses a second employer source with the same URL", async () => {
    const { jobId } = await boardSave();
    expect(
      await sqlState(
        db.insert(jobSource).values({ candidateId, jobId, url: URL, method: "jsonld", ats: null }),
      ),
    ).toBe(UNIQUE_VIOLATION);
  });

  it("refuses a second provider source with the same URL", async () => {
    const jobId = await providerFirst();
    expect(
      await sqlState(
        db
          .insert(jobSource)
          .values({ candidateId, jobId, ...providerSource(), providerPostingId: "fj-7002" }),
      ),
    ).toBe(UNIQUE_VIOLATION);
  });
});
