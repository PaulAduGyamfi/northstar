import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";
import { readLastSelfSearch, recordSelfSearch, SELF_SEARCH_CHECKED } from "./self-search-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// "Search yourself" (NS-561, VIS-005): the candidate's "I looked", an event on the candidate.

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

const checks = () =>
  db
    .select({
      payload: domainEvent.payload,
      actor: domainEvent.actor,
      reason: domainEvent.reason,
      aggregate: domainEvent.aggregate,
    })
    .from(domainEvent)
    .where(eq(domainEvent.type, SELF_SEARCH_CHECKED));

describe("the search yourself check (NS-561)", () => {
  it("reads nothing before the first check", async () => {
    expect(await readLastSelfSearch(db, candidateId)).toBe(null);
  });

  it("records each check as its own event with no payload text, by the candidate", async () => {
    await recordSelfSearch(db, { candidateId, now: new Date("2026-11-01T10:00:00Z") });
    await recordSelfSearch(db, { candidateId, now: new Date("2026-12-01T10:00:00Z") });
    expect(await checks()).toEqual([
      {
        payload: {},
        actor: "user",
        reason: "You searched for yourself",
        aggregate: `candidate:${candidateId}`,
      },
      {
        payload: {},
        actor: "user",
        reason: "You searched for yourself",
        aggregate: `candidate:${candidateId}`,
      },
    ]);
  });

  it("reads the newest check", async () => {
    await recordSelfSearch(db, { candidateId, now: new Date("2026-11-01T10:00:00Z") });
    await recordSelfSearch(db, { candidateId, now: new Date("2026-12-01T10:00:00Z") });
    expect((await readLastSelfSearch(db, candidateId))?.toISOString()).toBe(
      "2026-12-01T10:00:00.000Z",
    );
  });

  it("keeps each candidate's checks to that candidate", async () => {
    await recordSelfSearch(db, { candidateId, now: new Date("2026-12-01T10:00:00Z") });
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect(await readLastSelfSearch(db, other)).toBe(null);
  });
});
