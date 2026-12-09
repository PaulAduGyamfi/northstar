import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consentPolicy } from "./consent-schema.js";
import { setConsentPolicy } from "./consent-write.js";
import type { Db } from "./db.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { killSwitch } from "./resilience-schema.js";
import { candidate } from "./schema.js";
import {
  createReusableTestDb,
  createTestDb,
  seedApplication,
  setGateClock,
  sqlState,
} from "./test/pglite.js";

// The per-file test database's reset (NS-368): a file that shares one database across its tests
// must see, before each test, exactly what a fresh database from the snapshot would show.

const RESTRICT_VIOLATION = "23001";

let db: Db;
let reset: () => Promise<void>;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, reset, close } = await createReusableTestDb());
});
afterAll(() => close());

const seed = async () => CandidateId.parse((await seedApplication(db, "queued")).candidateId);

describe("createReusableTestDb's reset", () => {
  it("empties every table", async () => {
    await seed();
    await reset();
    expect(await db.select().from(candidate)).toEqual([]);
  });

  it("starts identity counters again, as a fresh database would", async () => {
    await setConsentPolicy(db, { candidateId: await seed(), policy: "auto" });
    const [first] = await db.select({ position: consentPolicy.position }).from(consentPolicy);
    await reset();
    await setConsentPolicy(db, { candidateId: await seed(), policy: "auto" });
    const [again] = await db.select({ position: consentPolicy.position }).from(consentPolicy);
    expect(again?.position).toBe(first?.position);
  });

  it("clears the Gate's test clock", async () => {
    await setGateClock(db, new Date("2026-11-25T12:00:00Z"));
    await reset();
    const result = (await db.execute(
      sql`select coalesce(current_setting('northstar.gate_test_now', true), '') as now`,
    )) as unknown as { rows: { now: string }[] };
    expect(result.rows[0]?.now).toBe("");
  });

  it("leaves the append-only guards on for the next test", async () => {
    await reset();
    const candidateId = await seed();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "vault",
      enabled: false,
      actor: "system",
      reason: "test",
    });
    expect(await sqlState(db.update(killSwitch).set({ enabled: true }))).toBe(RESTRICT_VIOLATION);
  });

  it("turns back on a table's triggers a test switched off", async () => {
    await reset();
    await db.execute(sql`alter table kill_switch disable trigger user`);
    await reset();
    const candidateId = await seed();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "vault",
      enabled: false,
      actor: "system",
      reason: "test",
    });
    expect(await sqlState(db.update(killSwitch).set({ enabled: true }))).toBe(RESTRICT_VIOLATION);
  });

  it("matches a fresh database, which the migrations leave with no rows in any table", async () => {
    const fresh = await createReusableTestDb();
    try {
      const tables = (await fresh.db.execute(
        sql`select quote_ident(tablename) as name from pg_tables where schemaname = 'public'`,
      )) as unknown as { rows: { name: string }[] };
      const withRows: string[] = [];
      for (const { name } of tables.rows) {
        const count = (await fresh.db.execute(
          sql.raw(`select count(*)::int as n from public.${name}`),
        )) as unknown as { rows: { n: number }[] };
        if ((count.rows[0]?.n ?? 0) > 0) withRows.push(name);
      }
      expect([tables.rows.length > 0, withRows]).toEqual([true, []]);
    } finally {
      await fresh.close();
    }
  });

  it("gives every createTestDb call in a file the same database, emptied first", async () => {
    const first = await createTestDb();
    await seedApplication(first.db, "queued");
    const before = await first.db.select().from(candidate);
    const second = await createTestDb();
    expect([
      before.length,
      second.db === first.db,
      await second.db.select().from(candidate),
    ]).toEqual([1, true, []]);
  });

  it("starts a fresh database after a test that changed the schema", async () => {
    const first = await createTestDb();
    await first.db.execute(
      sql`create function zz_left_behind() returns int language sql as 'select 1'`,
    );
    const second = await createTestDb();
    const left = (await second.db.execute(
      sql`select count(*)::int as n from pg_proc where proname = 'zz_left_behind'`,
    )) as unknown as { rows: { n: number }[] };
    expect([second.db === first.db, left.rows[0]?.n]).toEqual([false, 0]);
  });
});
