import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// Whether the database's updates are applied (NS-295, `beta:check`): how many migrations the
// database has, through migration 0118's `northstar_applied_migrations()` (a count only, which the
// app role may run), against how many the committed journal lists. Read-only.

// src/ (tests) and dist/ (built) are both one folder under the package, beside `migrations/`.
const JOURNAL = new URL("../migrations/meta/_journal.json", import.meta.url);

// Postgres's "no such function": a database older than migration 0118.
const UNDEFINED_FUNCTION = "42883";

export type MigrationState = {
  // How many the database has applied; null when it is older than the counting function.
  applied: number | null;
  // How many migration files are committed.
  expected: number;
};

export async function readMigrationState(
  db: Db,
  journal: () => Promise<string> = () => readFile(JOURNAL, "utf8"),
): Promise<MigrationState> {
  const expected = journalLength(await journal());
  try {
    const result = (await db.execute(
      sql`select northstar_applied_migrations() as applied`,
    )) as unknown as { rows: { applied?: unknown }[] };
    const applied = Number(result.rows[0]?.applied);
    return { applied: Number.isInteger(applied) ? applied : null, expected };
  } catch (error) {
    if (pgCode(error) === UNDEFINED_FUNCTION) return { applied: null, expected };
    throw error;
  }
}

// Updates are waiting when the database has fewer than the files, or can't say.
export const updatesWaiting = (state: MigrationState): boolean =>
  state.applied === null || state.applied < state.expected;

function journalLength(text: string): number {
  const entries = (JSON.parse(text) as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) throw new Error("the migration journal has no entries");
  return entries.length;
}

// The Postgres error code (SQLSTATE); Drizzle wraps driver errors in a cause.
function pgCode(error: unknown): string | null {
  const own = (error as { code?: unknown }).code;
  const cause = (error as { cause?: { code?: unknown } }).cause?.code;
  const code = typeof own === "string" ? own : cause;
  return typeof code === "string" ? code : null;
}
