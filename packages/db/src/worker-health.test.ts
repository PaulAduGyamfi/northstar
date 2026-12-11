import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readSystemHealth } from "./health-read.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { workerHeartbeat } from "./worker-health-schema.js";
import { readWorkerHeartbeats, recordWorkerHeartbeat } from "./worker-health-write.js";

// The worker's heartbeats (NS-225 slice 3): one row per queue, on the database's clock, read into
// the health model so a stopped pool shows on Health.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
const STARTED = new Date("2026-11-27T18:00:00Z");

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

// Moves a queue's last beat back by `seconds`, as if the pool had gone quiet.
async function quietFor(queue: string, seconds: number): Promise<void> {
  await db
    .update(workerHeartbeat)
    .set({ lastSeenAt: sql`now() - make_interval(secs => ${seconds})` })
    .where(eq(workerHeartbeat.queue, queue));
}

describe("recordWorkerHeartbeat", () => {
  it("keeps one row per queue, moving its last beat to now", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "pipeline",
      enabled: true,
      startedAt: STARTED,
    });
    await quietFor("pipeline", 120);
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "pipeline",
      enabled: true,
      startedAt: STARTED,
    });
    const rows = await db.select().from(workerHeartbeat);
    expect([rows.length, await readWorkerHeartbeats(db, candidateId)]).toEqual([
      1,
      [{ queue: "pipeline", enabled: true, secondsSinceSeen: 0, readiness: null }],
    ]);
  });

  it("refuses a queue that doesn't exist", async () => {
    await expect(
      recordWorkerHeartbeat(db, candidateId, {
        queue: "sourcing" as never,
        enabled: true,
        startedAt: STARTED,
      }),
    ).rejects.toThrow();
  });

  it("reads only the candidate's own pools", async () => {
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    await recordWorkerHeartbeat(db, other, {
      queue: "pipeline",
      enabled: true,
      startedAt: STARTED,
    });
    expect(await readWorkerHeartbeats(db, candidateId)).toEqual([]);
  });
});

describe("the browser pool's readiness (NS-360 slice 2)", () => {
  it("stores the code with the beat and clears it on a later beat with none", async () => {
    const beat = (readiness: "no_browser" | "headless_shell" | null) =>
      recordWorkerHeartbeat(db, candidateId, {
        queue: "apply-browser",
        enabled: false,
        startedAt: STARTED,
        readiness,
      });
    await beat("no_browser");
    const first = (await readWorkerHeartbeats(db, candidateId))[0]?.readiness;
    await beat(null);
    const second = (await readWorkerHeartbeats(db, candidateId))[0]?.readiness;
    expect([first, second]).toEqual(["no_browser", null]);
  });

  it("refuses an unknown code, and any code on the pipeline pool's row", async () => {
    const refused = async (queue: "pipeline" | "apply-browser", readiness: string) =>
      recordWorkerHeartbeat(db, candidateId, {
        queue,
        enabled: true,
        startedAt: STARTED,
        readiness: readiness as never,
      }).then(
        () => false,
        () => true,
      );
    expect([
      await refused("apply-browser", "broken"),
      await refused("pipeline", "no_browser"),
    ]).toEqual([true, true]);
  });

  it("shows a pool with no browser as needing setup, and a headless shell as degraded", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: false,
      startedAt: STARTED,
      readiness: "no_browser",
    });
    const read = async () =>
      (await readSystemHealth(db, candidateId)).subsystems
        .filter((s) => s.subsystem === "worker:apply-browser")
        .map((s) => [s.kind, s.health, s.reason]);
    const noBrowser = await read();
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: true,
      startedAt: STARTED,
      readiness: "headless_shell",
    });
    expect([noBrowser, await read()]).toEqual([
      [["setup", "down", "Send applications you approved is on, but no browser is set up for it"]],
      [["setup", "degraded", "Running, but its browser can't fill forms on other career sites"]],
    ]);
  });
});

describe("a pool that stopped while sending may be on (NS-367)", () => {
  it("stores both stop codes on the browser pool's row and refuses them on the pipeline's", async () => {
    const stored = async (
      queue: "pipeline" | "apply-browser",
      readiness: "start_failed" | "setting_unreadable",
    ) =>
      recordWorkerHeartbeat(db, candidateId, {
        queue,
        enabled: false,
        startedAt: STARTED,
        readiness,
      }).then(
        async () =>
          (await readWorkerHeartbeats(db, candidateId)).find((b) => b.queue === queue)?.readiness,
        () => "refused",
      );
    expect([
      await stored("apply-browser", "start_failed"),
      await stored("apply-browser", "setting_unreadable"),
      await stored("pipeline", "start_failed"),
      await stored("pipeline", "setting_unreadable"),
    ]).toEqual(["start_failed", "setting_unreadable", "refused", "refused"]);
  });
});

describe("readSystemHealth with worker pools", () => {
  it("shows a pool that went quiet as down and one turned off as off", async () => {
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "pipeline",
      enabled: true,
      startedAt: STARTED,
    });
    await recordWorkerHeartbeat(db, candidateId, {
      queue: "apply-browser",
      enabled: false,
      startedAt: STARTED,
    });
    await quietFor("pipeline", 600);
    const workers = (await readSystemHealth(db, candidateId)).subsystems.filter(
      (s) => s.kind === "worker",
    );
    expect(workers.map((w) => [w.subsystem, w.health, w.reason])).toEqual([
      ["worker:pipeline", "down", "Not running: last seen 10 minutes ago"],
      ["worker:apply-browser", "healthy", "Turned off in Northstar's settings"],
    ]);
  });
});
