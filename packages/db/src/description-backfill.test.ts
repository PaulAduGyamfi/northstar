import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readDescriptionGaps, recordDescriptionRead } from "./description-backfill-write.js";
import { readFeed } from "./feed-read.js";
import { type Ats, type JobFields, saveIngestedJob } from "./job-write.js";
import { job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Descriptions read again for jobs saved without one (#794 item 30's backfill), on PGlite.
// Synthetic postings on invented tenants.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const FIELDS: JobFields = {
  title: "Backend Engineer",
  company: "Initech",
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
  description: null,
  postedAt: null,
};

const WD = (n: number) =>
  `https://initech.wd5.myworkdayjobs.com/Careers/job/Remote/Backend-Engineer_R-${1000 + n}`;

async function saved(
  n: number,
  ats: Ats | null,
  over: Partial<JobFields> = {},
  url = WD(n),
): Promise<string> {
  const result = await saveIngestedJob(db, {
    candidateId,
    // A distinct title each, so the dedupe rule never merges two test jobs.
    fields: { ...FIELDS, title: `Backend Engineer ${n}`, ats, ...over },
    source: { url, method: "ats_api", ats, atsPostingId: ats ? `initech/R-${1000 + n}` : null },
    mergeInto: null,
  });
  return result.jobId;
}

const descriptionOf = async (jobId: string) =>
  (await db.select({ d: job.description }).from(job).where(eq(job.id, jobId)))[0]?.d;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

describe("readDescriptionGaps", () => {
  it("lists a ready Workday job with no description, with its posting's link", async () => {
    const jobId = await saved(1, "workday");
    expect(await readDescriptionGaps(db, candidateId, 10)).toEqual([
      { jobId, ats: "workday", url: WD(1) },
    ]);
  });

  it("leaves out a job with a description, one on another ATS and a draft", async () => {
    await saved(1, "workday", { description: "Go and Postgres." });
    await saved(2, "greenhouse", {}, "https://boards.greenhouse.io/initech/jobs/1002");
    await saved(3, "workday", { company: null });
    expect(await readDescriptionGaps(db, candidateId, 10)).toEqual([]);
  });

  it("leaves out a job once its read is recorded, whatever it found", async () => {
    const jobId = await saved(
      1,
      "smartrecruiters",
      {},
      "https://jobs.smartrecruiters.com/Initech/1001",
    );
    await recordDescriptionRead(db, {
      candidateId,
      jobId,
      ats: "smartrecruiters",
      outcome: { kind: "unavailable" },
    });
    expect(await readDescriptionGaps(db, candidateId, 10)).toEqual([]);
  });
});

describe("recordDescriptionRead", () => {
  it("fills the description once and writes one event with no text", async () => {
    const jobId = await saved(1, "workday");
    const read = { kind: "found" as const, description: "  Go and Postgres.  " };
    const first = await recordDescriptionRead(db, {
      candidateId,
      jobId,
      ats: "workday",
      outcome: read,
    });
    const again = await recordDescriptionRead(db, {
      candidateId,
      jobId,
      ats: "workday",
      outcome: read,
    });
    const feed = await readFeed(db, candidateId, { limit: 10 });
    const events = feed.filter((i) => i.type.startsWith("job.description_read"));
    expect([first, again, await descriptionOf(jobId), events.map((e) => [e.type, e.line])]).toEqual(
      [
        { kind: "filled" },
        { kind: "skipped" },
        "Go and Postgres.",
        [["job.description_read", "Northstar read a saved job's description from its posting"]],
      ],
    );
  });

  it("records a posting that had nothing usable as tried, and leaves the job as it was", async () => {
    const jobId = await saved(1, "workday");
    const result = await recordDescriptionRead(db, {
      candidateId,
      jobId,
      ats: "workday",
      outcome: { kind: "unavailable" },
    });
    expect([result, await descriptionOf(jobId)]).toEqual([{ kind: "tried" }, null]);
  });

  it("never writes over a description stored meanwhile", async () => {
    const jobId = await saved(1, "workday", { description: "Paul's own copy." });
    const result = await recordDescriptionRead(db, {
      candidateId,
      jobId,
      ats: "workday",
      outcome: { kind: "found", description: "From the posting." },
    });
    expect([result, await descriptionOf(jobId)]).toEqual([{ kind: "skipped" }, "Paul's own copy."]);
  });
});
