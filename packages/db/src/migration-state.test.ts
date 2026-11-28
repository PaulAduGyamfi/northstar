import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readMigrationState, updatesWaiting } from "./migration-state.js";
import { createTestDb } from "./test/pglite.js";

// Whether the database's updates are applied (NS-295) on PGlite with every migration applied.

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

describe("readMigrationState (NS-295)", () => {
  it("counts every committed migration as applied on a fully migrated database", async () => {
    const state = await readMigrationState(db);
    expect([state.applied === state.expected, state.expected > 118, updatesWaiting(state)]).toEqual(
      [true, true, false],
    );
  });

  it("says updates are waiting when the journal lists more files than the database applied", async () => {
    const state = await readMigrationState(db, async () =>
      JSON.stringify({ entries: Array.from({ length: 500 }, (_, idx) => ({ idx })) }),
    );
    expect([state.expected, updatesWaiting(state)]).toEqual([500, true]);
  });

  it("lets the app role read the count", async () => {
    await db.execute(sql`set role northstar_app`);
    const state = await readMigrationState(db);
    expect(state.applied === state.expected).toBe(true);
  });

  it("reads a database without the counting function as waiting for updates", async () => {
    await db.execute(sql`drop function northstar_applied_migrations()`);
    const state = await readMigrationState(db);
    expect([state.applied, updatesWaiting(state)]).toEqual([null, true]);
  });

  it("never lets anyone but the app role and the owner run the function", async () => {
    const rows = (await db.execute(
      sql`select has_function_privilege('public', 'northstar_applied_migrations()', 'execute') as allowed`,
    )) as unknown as { rows: { allowed: boolean }[] };
    expect(rows.rows[0]?.allowed).toBe(false);
  });
});
