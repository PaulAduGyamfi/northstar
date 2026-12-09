import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boardPollLease } from "./board-poll-lease-schema.js";
import { releasePollLease, takePollLease } from "./board-poll-lease-write.js";
import type { Db } from "./db.js";
import { readSystemHealth } from "./health-read.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { addWatch, listWatches, retryWatch, savePollResult } from "./watch-write.js";

// One board poll pass at a time (NS-356), and the empty streak Health reads.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const NOW = new Date("2026-12-09T12:00:00Z");

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

// Moves the lease's expiry into the past, as if its holder had died.
async function expire(): Promise<void> {
  await db
    .update(boardPollLease)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(boardPollLease.candidateId, candidateId));
}

describe("takePollLease", () => {
  it("gives a free lease to the first pass and refuses a second while it is live", async () => {
    expect([
      await takePollLease(db, candidateId, A),
      await takePollLease(db, candidateId, B),
    ]).toEqual([true, false]);
  });

  it("renews the lease for the pass that holds it", async () => {
    await takePollLease(db, candidateId, A);
    expect(await takePollLease(db, candidateId, A)).toBe(true);
  });

  it("lets another pass take a lease that has run out", async () => {
    await takePollLease(db, candidateId, A);
    await expire();
    expect([
      await takePollLease(db, candidateId, B),
      await takePollLease(db, candidateId, A),
    ]).toEqual([true, false]);
  });

  it("frees the lease on release, so the next pass takes it", async () => {
    await takePollLease(db, candidateId, A);
    await releasePollLease(db, candidateId, A);
    expect(await takePollLease(db, candidateId, B)).toBe(true);
  });

  it("never releases another pass's lease", async () => {
    await takePollLease(db, candidateId, A);
    await releasePollLease(db, candidateId, B);
    expect(await takePollLease(db, candidateId, B)).toBe(false);
  });
});

describe("the empty streak (NS-356)", () => {
  const globex = {
    ats: "greenhouse" as const,
    board: "globex",
    url: "https://boards.greenhouse.io/globex",
    tier: 1 as const,
  };
  const empty = { outcome: "ok" as const, seen: 0, added: 0, failed: 0, errorName: null };
  const next = (consecutiveEmpty: number) => ({
    nextPollAt: NOW,
    status: "ok" as const,
    consecutiveFailures: 0,
    consecutiveEmpty,
  });

  it("stores the streak, and Health flags the board once it reaches five", async () => {
    const { id } = await addWatch(db, { candidateId, now: NOW, watch: globex });
    await savePollResult(db, { candidateId, watchId: id, now: NOW, result: empty, next: next(5) });
    const [watch] = await listWatches(db, candidateId);
    const board = (await readSystemHealth(db, candidateId)).subsystems.find(
      (s) => s.kind === "board",
    );
    expect([watch?.consecutiveEmpty, board?.health]).toEqual([5, "degraded"]);
  });

  it("clears the streak when Paul retries the board", async () => {
    const { id } = await addWatch(db, { candidateId, now: NOW, watch: globex });
    await savePollResult(db, { candidateId, watchId: id, now: NOW, result: empty, next: next(5) });
    await retryWatch(db, { candidateId, watchId: id, now: NOW });
    const [watch] = await listWatches(db, candidateId);
    expect(watch?.consecutiveEmpty).toBe(0);
  });
});
