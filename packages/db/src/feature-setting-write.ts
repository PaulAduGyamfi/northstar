import {
  type CandidateId,
  encodeFeatureValue,
  FEATURE_SPECS,
  type FeatureKey,
  type FeatureValue,
  isFeatureKey,
} from "@northstar/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { featureSetting } from "./feature-setting-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// Paul's feature settings (NS-319, ADR-0035): the only writer and reader of feature_setting. The
// stored text is the newest per key; null means "the starting setting" (effectiveFeature in
// packages/domain merges it with the environment's value).

export type StoredFeatures = Partial<Record<FeatureKey, string | null>>;

export type FeatureRefusal = { kind: "InvalidFeatureSetting"; key: string };

// Paul's newest stored value per key; a key he never set is absent.
export async function readFeatureSettings(
  db: Pick<Db, "selectDistinctOn">,
  candidateId: CandidateId,
): Promise<StoredFeatures> {
  // Newest row per key: one row per key, so the result is tiny.
  const rows = await db
    .selectDistinctOn([featureSetting.key], {
      key: featureSetting.key,
      value: featureSetting.value,
    })
    .from(featureSetting)
    .where(eq(featureSetting.candidateId, candidateId))
    .orderBy(featureSetting.key, desc(featureSetting.position));
  const out: StoredFeatures = {};
  for (const r of rows) if (isFeatureKey(r.key)) out[r.key] = r.value;
  return out;
}

// One key's newest stored value, or undefined when Paul never set it.
async function readOne(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  key: FeatureKey,
): Promise<string | null | undefined> {
  const [row] = await db
    .select({ value: featureSetting.value })
    .from(featureSetting)
    .where(and(eq(featureSetting.candidateId, candidateId), eq(featureSetting.key, key)))
    .orderBy(desc(featureSetting.position))
    .limit(1);
  return row === undefined ? undefined : row.value;
}

// Stores Paul's change of one setting (null: back to the starting setting) as a new row, with a
// `features.setting_changed` event. The same value as the newest stores nothing; a key Paul never
// set and a reset store nothing either.
export async function setFeatureSetting(
  db: Db,
  input: { candidateId: CandidateId; key: string; value: FeatureValue | null },
): Promise<{ ok: true; value: { saved: boolean } } | { ok: false; error: FeatureRefusal }> {
  const { key } = input;
  if (!isFeatureKey(key)) return { ok: false, error: { kind: "InvalidFeatureSetting", key } };
  const text = input.value === null ? null : encodeFeatureValue(FEATURE_SPECS[key], input.value);
  if (input.value !== null && text === null) {
    return { ok: false, error: { kind: "InvalidFeatureSetting", key } };
  }
  try {
    return await inSpan("features.setting_set", { "northstar.features.key": key }, (span) =>
      db.transaction(async (tx) => {
        // The candidate's row lock serializes changes, so two saves can't both see the same newest.
        await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
        const current = await readOne(tx, input.candidateId, key);
        const unchanged = current === undefined ? text === null : current === text;
        span.setAttribute("northstar.features.saved", !unchanged);
        if (unchanged) return { ok: true as const, value: { saved: false } };
        const [row] = await tx
          .insert(featureSetting)
          .values({ candidateId: input.candidateId, key, value: text })
          .returning({ id: featureSetting.id, createdAt: featureSetting.createdAt });
        if (!row) throw new Error("feature_setting insert returned no row");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `feature_setting:${row.id}`,
          type: "features.setting_changed",
          actor: "user",
          // Fixed words only: the feed shows this sentence.
          reason:
            text === "on"
              ? "You turned on a Northstar feature"
              : text === "off"
                ? "You turned off a Northstar feature"
                : "You changed a Northstar setting",
          // The key and its new value only (on, off, a number or null), never anything of Paul's.
          payload: { settingId: row.id, key, value: text },
          idempotencyKey: `feature_setting:${row.id}`,
          at: row.createdAt,
        });
        return { ok: true as const, value: { saved: true } };
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters.
    throw new Error("features.setting_set failed");
  }
}
