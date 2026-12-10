import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readExtractableDrafts, recordDraftExtract } from "./draft-extract-write.js";
import { readFeed } from "./feed-read.js";
import { type JobFields, saveIngestedJob, setJobField } from "./job-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Drafts read again with the job-extract route (NS-374 item 32), on PGlite. Synthetic postings.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const FIELDS: JobFields = {
  title: null,
  company: null,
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
  description: "Initech is hiring a Backend Engineer. Go and Postgres.",
  postedAt: null,
};

async function draft(n: number, over: Partial<JobFields> = {}): Promise<string> {
  const saved = await saveIngestedJob(db, {
    candidateId,
    fields: { ...FIELDS, ...over },
    source: {
      url: `https://news.ycombinator.com/item?id=${4000 + n}`,
      method: "text",
      ats: null,
      atsPostingId: null,
    },
    mergeInto: null,
  });
  return saved.jobId;
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

describe("readExtractableDrafts", () => {
  it("lists a draft with a description, with its posting's link and no company", async () => {
    const jobId = await draft(1);
    expect(await readExtractableDrafts(db, candidateId, 10)).toEqual([
      {
        jobId,
        url: "https://news.ycombinator.com/item?id=4001",
        title: null,
        hasCompany: false,
        description: FIELDS.description,
      },
    ]);
  });

  it("leaves out a draft with no description and one already tried", async () => {
    await draft(1, { description: null });
    const tried = await draft(2);
    await recordDraftExtract(db, { candidateId, jobId: tried, outcome: { kind: "unreadable" } });
    expect(await readExtractableDrafts(db, candidateId, 10)).toEqual([]);
  });
});

describe("recordDraftExtract", () => {
  it("fills a draft's title and company, makes it ready, and says Northstar did it", async () => {
    const jobId = await draft(1);
    const result = await recordDraftExtract(db, {
      candidateId,
      jobId,
      outcome: { kind: "found", title: "Backend Engineer", company: "Initech" },
    });
    const feed = await readFeed(db, candidateId, { limit: 5 });
    expect([
      result,
      feed.filter((i) => i.type === "job.draft_completed").map((i) => i.line),
    ]).toEqual([
      { kind: "filled", status: "ready", fields: ["title", "company"] },
      ["Northstar completed a draft job (title and company)"],
    ]);
  });

  it("never overwrites a field Paul set: only the missing one is filled", async () => {
    const jobId = await draft(1);
    await setJobField(db, { candidateId, jobId, field: "title", value: "Platform Engineer" });
    const result = await recordDraftExtract(db, {
      candidateId,
      jobId,
      outcome: { kind: "found", title: "Backend Engineer", company: "Initech" },
    });
    const [row] = await db.query.job.findMany({ where: (j, { eq }) => eq(j.id, jobId) });
    expect([result, row?.title, row?.status]).toEqual([
      { kind: "filled", status: "ready", fields: ["company"] },
      "Platform Engineer",
      "ready",
    ]);
  });

  it("records a try that found nothing once, so the draft is never read again", async () => {
    const jobId = await draft(1);
    const first = await recordDraftExtract(db, {
      candidateId,
      jobId,
      outcome: { kind: "found", title: null, company: null },
    });
    const again = await recordDraftExtract(db, {
      candidateId,
      jobId,
      outcome: { kind: "found", title: "Backend Engineer", company: "Initech" },
    });
    expect([first, again]).toEqual([{ kind: "tried", outcome: "not_found" }, { kind: "skipped" }]);
  });

  it("skips a job that is no longer a draft", async () => {
    const jobId = await draft(1, { title: "Backend Engineer", company: "Initech" });
    expect(
      await recordDraftExtract(db, { candidateId, jobId, outcome: { kind: "not_a_job" } }),
    ).toEqual({ kind: "skipped" });
  });
});

describe("recordDraftExtract's bound", () => {
  it("stores no name longer than Paul's own fill takes, and records it as not found", async () => {
    const jobId = await draft(1);
    expect(
      await recordDraftExtract(db, {
        candidateId,
        jobId,
        outcome: { kind: "found", title: "A".repeat(201), company: null },
      }),
    ).toEqual({ kind: "tried", outcome: "not_found" });
  });
});
