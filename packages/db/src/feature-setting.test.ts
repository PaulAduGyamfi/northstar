import { CandidateId, FEATURE_KEYS } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { featureSetting } from "./feature-setting-schema.js";
import {
  readFeatureSettings,
  setFeaturePreset,
  setFeatureSetting,
} from "./feature-setting-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Paul's feature settings (NS-319, ADR-0035). Synthetic values only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});

afterEach(async () => {
  await close();
});

const events = () =>
  db
    .select({ payload: domainEvent.payload, reason: domainEvent.reason, actor: domainEvent.actor })
    .from(domainEvent)
    .where(eq(domainEvent.type, "features.setting_changed"));

describe("setFeatureSetting and readFeatureSettings", () => {
  it("reads nothing before Paul sets any feature", async () => {
    expect(await readFeatureSettings(db, candidateId)).toEqual({});
  });

  it("stores a switch turned on with one event naming the key and value only", async () => {
    const r = await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
    expect(r).toEqual({ ok: true, value: { saved: true } });
    expect(await readFeatureSettings(db, candidateId)).toEqual({ job_pipeline: "on" });
    const [e] = await events();
    expect(e?.reason).toBe("You turned on a Northstar feature");
    expect(e?.actor).toBe("user");
    expect(Object.keys(e?.payload as object).sort()).toEqual(["key", "settingId", "value"]);
  });

  it("reads the newest value per key", async () => {
    await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
    await setFeatureSetting(db, { candidateId, key: "queue_daily_cap", value: 9 });
    await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: false });
    expect(await readFeatureSettings(db, candidateId)).toEqual({
      job_pipeline: "off",
      queue_daily_cap: "9",
    });
  });

  it("stores nothing when the value is the same as the newest", async () => {
    await setFeatureSetting(db, { candidateId, key: "queue_daily_cap", value: 9 });
    const r = await setFeatureSetting(db, { candidateId, key: "queue_daily_cap", value: 9 });
    expect(r).toEqual({ ok: true, value: { saved: false } });
    expect((await db.select().from(featureSetting)).length).toBe(1);
    expect((await events()).length).toBe(1);
  });

  it("puts a setting back to the starting setting with a null row", async () => {
    await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
    expect(await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: null })).toEqual({
      ok: true,
      value: { saved: true },
    });
    expect(await readFeatureSettings(db, candidateId)).toEqual({ job_pipeline: null });
  });

  it("stores nothing for a reset of a setting Paul never changed", async () => {
    const r = await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: null });
    expect(r).toEqual({ ok: true, value: { saved: false } });
    expect((await db.select().from(featureSetting)).length).toBe(0);
  });

  it("refuses an unknown key and a value of the wrong kind or out of bounds", async () => {
    for (const [key, value] of [
      ["auto_apply", true],
      ["job_pipeline", 1],
      ["queue_daily_cap", 26],
      ["queue_daily_cap", true],
    ] as const) {
      expect(await setFeatureSetting(db, { candidateId, key, value })).toEqual({
        ok: false,
        error: { kind: "InvalidFeatureSetting", key },
      });
    }
    expect((await db.select().from(featureSetting)).length).toBe(0);
  });
});

describe("setFeaturePreset (NS-351 slice 2)", () => {
  const events = async (type: string) =>
    (await db.select().from(domainEvent)).filter((e) => e.type === type);

  it("stores every setting of the preset and one choice with its fixed feed words", async () => {
    const result = await setFeaturePreset(db, { candidateId, preset: "assisted" });
    const stored = await readFeatureSettings(db, candidateId);
    const chosen = await events("features.preset_chosen");
    expect([
      result,
      stored,
      (await events("features.setting_changed")).length,
      chosen.map((e) => [e.reason, e.payload, e.actor]),
    ]).toEqual([
      { ok: true, value: { changed: 8 } },
      {
        board_poll: "on",
        job_pipeline: "on",
        queue_daily_cap: "10",
        answer_drafts: "on",
        recruiter_extract: "on",
        recruiter_replies: "on",
        follow_up_nudges: "on",
        apply_browser: "on",
      },
      8,
      [["You chose “I approve each one”", { preset: "assisted", changed: 8 }, "user"]],
    ]);
  });

  it("stores nothing when the same preset is chosen twice", async () => {
    await setFeaturePreset(db, { candidateId, preset: "observe" });
    const again = await setFeaturePreset(db, { candidateId, preset: "observe" });
    expect([again, (await events("features.preset_chosen")).length]).toEqual([
      { ok: true, value: { changed: 0 } },
      1,
    ]);
  });

  it("writes only the settings that change when moving to another preset", async () => {
    await setFeaturePreset(db, { candidateId, preset: "assisted" });
    const moved = await setFeaturePreset(db, { candidateId, preset: "throughput" });
    expect([moved, (await readFeatureSettings(db, candidateId)).queue_daily_cap]).toEqual([
      { ok: true, value: { changed: 1 } },
      "25",
    ]);
  });

  it("never touches embeddings or their threshold", async () => {
    await setFeatureSetting(db, { candidateId, key: "job_embeddings", value: true });
    await setFeaturePreset(db, { candidateId, preset: "observe" });
    const stored = await readFeatureSettings(db, candidateId);
    expect([stored.job_embeddings, stored.duplicate_threshold]).toEqual(["on", undefined]);
  });

  it("stores none of a preset's settings when its last write fails", async () => {
    // A test-only trigger refuses the choice's own event, the transaction's last write.
    await db.execute(sql`create function refuse_preset_event() returns trigger language plpgsql as $$
      begin
        if new.type = 'features.preset_chosen' then raise exception 'refused for the test'; end if;
        return new;
      end $$`);
    await db.execute(
      sql`create trigger refuse_preset_event before insert on domain_event for each row execute function refuse_preset_event()`,
    );
    try {
      await expect(setFeaturePreset(db, { candidateId, preset: "assisted" })).rejects.toThrow();
      expect([
        await readFeatureSettings(db, candidateId),
        (await events("features.setting_changed")).length,
      ]).toEqual([{}, 0]);
    } finally {
      await db.execute(sql`drop trigger refuse_preset_event on domain_event`);
      await db.execute(sql`drop function refuse_preset_event()`);
    }
  });

  it("refuses a preset it doesn't know, storing nothing", async () => {
    const result = await setFeaturePreset(db, { candidateId, preset: "everything" });
    expect([result, await readFeatureSettings(db, candidateId)]).toEqual([
      { ok: false, error: { kind: "InvalidPreset", preset: "everything" } },
      {},
    ]);
  });
});

describe("feature_setting in the database", () => {
  it("lists exactly the catalog's keys in its CHECK", async () => {
    const r = (await db.execute(
      sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'feature_setting_key_known'`,
    )) as unknown as { rows: { def: string }[] };
    const def = String(r.rows[0]?.def);
    const keys = [...def.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(keys).toEqual([...FEATURE_KEYS].sort());
  });

  it("refuses a value of another shape", async () => {
    const insert = db
      .insert(featureSetting)
      .values({ candidateId, key: "job_pipeline", value: "maybe" });
    expect(await sqlState(insert)).toBe(CHECK_VIOLATION);
  });

  it("refuses an update, a delete and a truncate", async () => {
    await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
    expect(await sqlState(db.update(featureSetting).set({ value: "off" }))).toBe(
      RESTRICT_VIOLATION,
    );
    expect(await sqlState(db.delete(featureSetting))).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`truncate feature_setting`))).toBe(RESTRICT_VIOLATION);
  });
});
