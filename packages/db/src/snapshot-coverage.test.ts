import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { createTestDb } from "./test/pglite.js";

// NS-503: every table the migrations create is described by the newest Drizzle snapshot, so a
// hand-written migration can't leave a table that `db:generate` doesn't know about (it would
// otherwise write a migration creating or dropping it once a schema file names it).

const META = fileURLToPath(new URL("../migrations/meta/", import.meta.url));

function newestSnapshotTables(): string[] {
  const newest = readdirSync(META)
    .filter((name) => /^\d{4}_snapshot\.json$/.test(name))
    .sort()
    .at(-1);
  if (newest === undefined) throw new Error("no snapshot");
  const snapshot = JSON.parse(readFileSync(META + newest, "utf8")) as {
    tables: Record<string, unknown>;
  };
  return Object.keys(snapshot.tables).sort();
}

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

describe("the Drizzle snapshot (NS-503)", () => {
  it("describes exactly the tables the migrations create", async () => {
    const result = (await db.execute(
      sql`select 'public.' || tablename as name from pg_tables where schemaname = 'public' order by 1`,
    )) as unknown as { rows: { name: string }[] };
    const migrated = result.rows.map((row) => row.name).sort();
    expect(newestSnapshotTables()).toEqual(migrated);
  });
});
