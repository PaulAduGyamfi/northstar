import type { Db } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { describe, expect, it } from "vitest";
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
    );
    const error = await discover([lever("initech"), lever("globex")]).catch((e: unknown) => e);
    expect([error instanceof DiscoveryFailed, (error as DiscoveryFailed).failed]).toEqual([
      true,
      2,
    ]);
    expect(outcomes).toEqual(["failed", "failed"]);
  });
});
