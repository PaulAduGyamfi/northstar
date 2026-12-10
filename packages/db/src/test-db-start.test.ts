import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTestDb, sharedTestDbStarts } from "./test/pglite.js";

// The file's shared database starts while the setup file loads, outside every test hook (NS-370).
// Starting PGlite was the slow part of the first beforeEach of each file, and it passed Vitest's
// 10 s hook limit when CI ran every package's tests at once. Read here, at the module's top level,
// before any hook runs: a start moved into a beforeAll or beforeEach would read 0.
const startsBeforeAnyHook = sharedTestDbStarts();

describe("the shared test database's start", () => {
  it("has started before any hook of the file runs", () => {
    expect(startsBeforeAnyHook).toBe(1);
  });

  it("lets the file's first createTestDb start none, and gives a migrated database", async () => {
    const { db } = await createTestDb();
    const tables = (await db.execute(
      sql`select count(*)::int as n from pg_tables where schemaname = 'public'`,
    )) as unknown as { rows: { n: number }[] };
    expect(sharedTestDbStarts()).toBe(1);
    expect(tables.rows[0]?.n ?? 0).toBeGreaterThan(0);
  });

  it("reuses that one database for the file's next test", async () => {
    await createTestDb();
    expect(sharedTestDbStarts()).toBe(1);
  });
});
