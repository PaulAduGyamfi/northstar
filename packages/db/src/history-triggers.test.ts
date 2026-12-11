import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { jobSource } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// NS-423: a job's sources are history (search preferences and fit scores: fit.test.ts), guarded by the
// database (migration 0161), not only by the convention that their writers only insert.

const RESTRICT_VIOLATION = "23001";

let db: Db;
let close: () => Promise<void>;
let candidateId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  ({ candidateId, jobId } = await seedApplication(db, "discovered"));
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: "https://boards.greenhouse.io/examplecorp/jobs/4001",
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: "4001",
  });
});

afterEach(async () => {
  await close();
});

describe("history tables (NS-423)", () => {
  it("refuses to change or delete a job's source", async () => {
    expect([
      await sqlState(
        db.update(jobSource).set({ method: "jsonld" }).where(eq(jobSource.jobId, jobId)),
      ),
      await sqlState(db.delete(jobSource).where(eq(jobSource.jobId, jobId))),
      await sqlState(db.execute(sql`truncate job_source cascade`)),
    ]).toEqual([RESTRICT_VIOLATION, RESTRICT_VIOLATION, RESTRICT_VIOLATION]);
  });
});
