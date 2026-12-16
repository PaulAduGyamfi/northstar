import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readFeed } from "./feed-read.js";
import {
  readJobsAddedByUser,
  readSavedJobs,
  recordJobAddedByUser,
  removeSavedJob,
} from "./job-added-write.js";
import { readJobDetail } from "./job-detail-read.js";
import { listJobs } from "./job-write.js";
import { linkAlert } from "./linkedin-alerts.js";
import { job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Jobs Paul added himself (NS-338), on PGlite. Synthetic ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  jobId = seeded.jobId;
});
afterEach(() => close());

describe("jobs Paul added", () => {
  it("records a job once, lists it, and says so in the feed", async () => {
    const at = new Date("2026-12-03T12:00:00Z");
    const first = await recordJobAddedByUser(db, { candidateId, jobId, now: at });
    const again = await recordJobAddedByUser(db, { candidateId, jobId, now: at });
    const feed = await readFeed(db, candidateId, { limit: 5 });
    expect([
      first,
      again,
      await readJobsAddedByUser(db, candidateId),
      feed.filter((i) => i.type === "job.added_by_you").map((i) => i.line),
    ]).toEqual(["recorded", "exists", [{ jobId, addedAt: at }], ["You added a job"]]);
  });

  it("refuses a job that isn't the candidate's own", async () => {
    expect(
      await recordJobAddedByUser(db, {
        candidateId,
        jobId: "00000000-0000-4000-8000-000000000001",
      }),
    ).toBe("not_found");
  });

  it("lists nothing before Paul adds a job", async () => {
    expect(await readJobsAddedByUser(db, candidateId)).toEqual([]);
  });

  it("keeps older saves for pagination while bounding the legacy list", async () => {
    const jobs = await db
      .insert(job)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          candidateId,
          status: "draft",
          url: `https://jobs.example.com/${i}`,
        })),
      )
      .returning({ id: job.id });
    await recordJobAddedByUser(db, { candidateId, jobId, now: new Date(0) });
    for (const { id } of jobs) await recordJobAddedByUser(db, { candidateId, jobId: id });
    const full = await readSavedJobs(db, candidateId, "all");
    expect(full.added).toHaveLength(51);
    expect(full.added.at(-1)?.jobId).toBe(jobId);
    expect(await readJobsAddedByUser(db, candidateId)).toEqual(full.added.slice(0, 50));
  });

  it("remembers LinkedIn provenance for a capture with an employer URL and no email", async () => {
    const url = "https://jobs.example.com/backend-engineer";
    await recordJobAddedByUser(db, { candidateId, jobId });
    expect((await listJobs(db, candidateId))[0]).not.toHaveProperty("linkedin");
    await linkAlert(db, candidateId, "415", jobId, url);
    expect(await listJobs(db, candidateId)).toMatchObject([{ id: jobId, url, linkedin: true }]);
  });
});

it("removes a save once, keeps the submitted application and lets an explicit save restore it", async () => {
  const input = { candidateId, jobId, now: new Date("2026-12-03T12:00:00Z") };
  await recordJobAddedByUser(db, input);
  const other = await seedApplication(db, "queued");
  expect(
    await removeSavedJob(db, { ...input, candidateId: CandidateId.parse(other.candidateId) }),
  ).toBe("not_found");
  expect(await removeSavedJob(db, input)).toBe("recorded");
  expect(await removeSavedJob(db, input)).toBe("exists");
  expect((await readJobDetail(db, candidateId, jobId))?.application?.status).toBe("submitted");
  expect(await readSavedJobs(db, candidateId)).toEqual({ added: [], removed: new Set([jobId]) });
  expect(await recordJobAddedByUser(db, input)).toBe("recorded");
  expect(await readSavedJobs(db, candidateId)).toEqual({
    added: [{ jobId, addedAt: input.now }],
    removed: new Set(),
  });
});
