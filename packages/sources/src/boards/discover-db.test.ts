import type { Db } from "@northstar/db";
import { listWatches, setKillSwitch, soleCandidate } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiscoveryFailed, dbDiscover } from "./discover-db.js";

// NS-317: a discovery that fails in the database is reported, never dropped silently.

const owner = CandidateId.parse("00000000-0000-4000-8000-000000000001");
const lever = (board: string) =>
  ({ ats: "lever", board, url: `https://jobs.lever.co/${board}` }) as const;

describe("dbDiscover (NS-317)", () => {
  it("tries every board and then throws DiscoveryFailed with how many failed", async () => {
    const broken = {
      transaction: () => Promise.reject(new Error("database down")),
    } as unknown as Db;
    const outcomes: string[] = [];
    const discover = dbDiscover(
      broken,
      () => owner,
      () => new Date("2026-12-02T12:00:00Z"),
      (o) => outcomes.push(o),
      async () => true,
    );
    const error = await discover([lever("initech"), lever("globex")]).catch((e: unknown) => e);
    expect([error instanceof DiscoveryFailed, (error as DiscoveryFailed).failed]).toEqual([
      true,
      2,
    ]);
    expect(outcomes).toEqual(["failed", "failed"]);
  });
});

describe("dbDiscover and the discovery switch (NS-330 slice 4)", () => {
  // A fresh database per test, made in the hook (as the package's other PGlite tests do): making
  // it takes seconds on CI, which the hook's limit allows and a test's 5 s doesn't.
  let db: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;
  const now = () => new Date("2026-12-03T12:00:00Z");

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    candidateId = await soleCandidate(db);
  });

  afterEach(async () => {
    await close();
  });

  it("adds nothing while finding new companies is stopped, and adds again once it is on", async () => {
    const outcomes: string[] = [];
    const discover = dbDiscover(
      db,
      () => candidateId,
      now,
      (o) => outcomes.push(o),
    );
    const flip = (enabled: boolean) =>
      setKillSwitch(db, {
        candidateId,
        subsystem: "source:discovery",
        enabled,
        actor: "user",
        reason: "Test",
      });
    await flip(false);
    await discover([lever("initech")]);
    const paused = (await listWatches(db, candidateId)).length;
    await flip(true);
    await discover([lever("initech")]);
    const resumed = (await listWatches(db, candidateId)).length;
    expect([outcomes, paused, resumed]).toEqual([["paused", "added"], 0, 1]);
  });

  it("adds nothing when the switch can't be read, counting each board failed (fail closed)", async () => {
    const outcomes: string[] = [];
    const discover = dbDiscover(
      db,
      () => candidateId,
      now,
      (o) => outcomes.push(o),
      () => Promise.reject(new Error("database down")),
    );
    const error = await discover([lever("initech"), lever("globex")]).catch((e: unknown) => e);
    expect([
      (error as DiscoveryFailed).failed,
      outcomes,
      (await listWatches(db, candidateId)).length,
    ]).toEqual([2, ["failed", "failed"], 0]);
  });

  it("holds back the rest of a run once finding new companies is stopped mid-run", async () => {
    const answers = [true, false];
    const outcomes: string[] = [];
    const discover = dbDiscover(
      db,
      () => candidateId,
      now,
      (o) => outcomes.push(o),
      async () => answers.shift() ?? false,
    );
    await discover([lever("initech"), lever("globex")]);
    expect([outcomes, (await listWatches(db, candidateId)).length]).toEqual([
      ["added", "paused"],
      1,
    ]);
  });
});
