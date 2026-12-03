import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readFeed } from "./feed-read.js";
import { readJobsAddedByUser, recordJobAddedByUser } from "./job-added-write.js";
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
});
