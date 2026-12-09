import { CandidateId, WORKER_LOOPS } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { workerLoopPass } from "./loop-pass-schema.js";
import { readLoopPasses, recordLoopPass } from "./loop-pass-write.js";
import { candidate } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

// Each background loop's last pass (NS-351 slice 3) on PGlite. Synthetic data only.

const CHECK_VIOLATION = "23514";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
});

afterEach(() => close());

describe("recordLoopPass and readLoopPasses", () => {
  it("reads nothing before any loop has run", async () => {
    expect(await readLoopPasses(db, candidateId)).toEqual([]);
  });

  it("keeps one row per loop, the newest pass replacing the one before", async () => {
    await recordLoopPass(db, candidateId, "board_poll", "failed");
    await recordLoopPass(db, candidateId, "board_poll", "ran");
    await recordLoopPass(db, candidateId, "stale_sweep", "off");
    expect(await readLoopPasses(db, candidateId)).toEqual([
      { loop: "board_poll", outcome: "ran", minutesAgo: 0 },
      { loop: "stale_sweep", outcome: "off", minutesAgo: 0 },
    ]);
  });

  it("gives a pass's age in whole minutes on the database's clock", async () => {
    await recordLoopPass(db, candidateId, "notify", "ran");
    await db.execute(
      sql`update worker_loop_pass set last_pass_at = now() - interval '7 minutes 30 seconds'`,
    );
    expect((await readLoopPasses(db, candidateId))[0]?.minutesAgo).toBe(7);
  });

  it("reads only the candidate's own passes", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    await recordLoopPass(db, CandidateId.parse(other.id), "notify", "ran");
    expect(await readLoopPasses(db, candidateId)).toEqual([]);
  });
});

describe("worker_loop_pass in the database", () => {
  it("lists exactly the catalog's loops in its CHECK", async () => {
    const r = (await db.execute(
      sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'worker_loop_pass_loop_known'`,
    )) as unknown as { rows: { def: string }[] };
    const loops = [...String(r.rows[0]?.def).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(loops).toEqual([...WORKER_LOOPS].sort());
  });

  it("refuses a loop or an outcome it doesn't know", async () => {
    const at = sql`now()`;
    const badLoop = db
      .insert(workerLoopPass)
      .values({ candidateId, loop: "retired", outcome: "ran", lastPassAt: at });
    const badOutcome = db
      .insert(workerLoopPass)
      .values({ candidateId, loop: "notify", outcome: "maybe", lastPassAt: at });
    expect([await sqlState(badLoop), await sqlState(badOutcome)]).toEqual([
      CHECK_VIOLATION,
      CHECK_VIOLATION,
    ]);
  });
});
