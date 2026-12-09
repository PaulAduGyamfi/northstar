import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consentPolicy } from "./consent-schema.js";
import { setConsentPolicy } from "./consent-write.js";
import type { Db } from "./db.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { killSwitch } from "./resilience-schema.js";
import { candidate } from "./schema.js";
import { createReusableTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";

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
});
