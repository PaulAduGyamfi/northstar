import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import {
  countJobDataRequests,
  JOB_DATA_REQUESTED,
  recordJobDataRequest,
} from "./job-data-request-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Requests to the job-data provider (NS-514): one event each, counted by UTC day and month.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});

afterEach(async () => {
  await close();
});

const at = (iso: string) => new Date(iso);

describe("job-data request counts (NS-514)", () => {
  it("counts today's and this month's requests by UTC, leaving out last month", async () => {
    await recordJobDataRequest(db, {
      candidateId,
      endpoint: "active-ats",
      now: at("2026-11-30T23:00:00Z"),
    });
    await recordJobDataRequest(db, {
      candidateId,
      endpoint: "active-ats",
      now: at("2026-12-01T00:30:00Z"),
    });
    await recordJobDataRequest(db, {
      candidateId,
      endpoint: "expired-ats",
      now: at("2026-12-17T09:00:00Z"),
    });
    await recordJobDataRequest(db, {
      candidateId,
      endpoint: "active-ats",
      now: at("2026-12-17T10:00:00Z"),
    });
    expect(await countJobDataRequests(db, candidateId, at("2026-12-17T12:00:00Z"))).toEqual({
      today: 2,
      month: 3,
    });
  });

  it("stores the endpoint only, by the system, with a fixed reason", async () => {
    await recordJobDataRequest(db, { candidateId, endpoint: "active-ats" });
    const rows = await db
      .select({
        actor: domainEvent.actor,
        payload: domainEvent.payload,
        reason: domainEvent.reason,
      })
      .from(domainEvent)
      .where(eq(domainEvent.type, JOB_DATA_REQUESTED));
    expect(rows).toEqual([
      {
        actor: "system",
        payload: { endpoint: "active-ats" },
        reason: "Northstar checked for new jobs",
      },
    ]);
  });
});
