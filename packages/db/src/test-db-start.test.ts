import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTestDb, sharedTestDbStarts } from "./test/pglite.js";

// The file's shared database starts while the setup file loads, outside every test hook (NS-370).
// Starting PGlite was the slow part of the first beforeEach of each file, and it passed Vitest's
// 10 s hook limit when CI ran every package's tests at once.
describe("the shared test database's start", () => {
  it("has started before the file's first test, so the first createTestDb starts none", async () => {
    const before = sharedTestDbStarts();
    const { db } = await createTestDb();
    const tables = (await db.execute(
      sql`select count(*)::int as n from pg_tables where schemaname = 'public'`,
    )) as unknown as { rows: { n: number }[] };
    expect([before, sharedTestDbStarts(), (tables.rows[0]?.n ?? 0) > 0]).toEqual([1, 1, true]);
  });

  it("reuses that one database for the file's next test", async () => {
    await createTestDb();
    expect(sharedTestDbStarts()).toBe(1);
  });
});
