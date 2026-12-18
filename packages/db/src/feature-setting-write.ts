import {
  type CandidateId,
  encodeFeatureValue,
  FEATURE_SPECS,
  type FeatureKey,
  type FeatureValue,
  isAutonomyPreset,
  isFeatureKey,
  PRESET_CHOSEN_WORDS,
  PRESET_KEYS,
  PRESET_VALUES,
} from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import { and, desc, eq, sql } from "drizzle-orm";
import { revokeCardLink } from "./career-dna-publish-write.js";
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

// Writes one key's new stored text inside a caller's transaction (the candidate's row lock already
// held): a new row and its `features.setting_changed` event, or nothing when it equals the newest.
// A key Paul never set and a reset store nothing either.
async function writeOne(
  tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
  span: Span,
  candidateId: CandidateId,
  key: FeatureKey,
  text: string | null,
): Promise<boolean> {
  const current = await readOne(tx, candidateId, key);
  const unchanged = current === undefined ? text === null : current === text;
  if (unchanged) return false;
  const [row] = await tx
    .insert(featureSetting)
    .values({ candidateId, key, value: text })
    .returning({ id: featureSetting.id, createdAt: featureSetting.createdAt });
  if (!row) throw new Error("feature_setting insert returned no row");
  await appendEvent(tx, span, {
    candidateId,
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
  return true;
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
        const saved = await writeOne(tx, span, input.candidateId, key, text);
        // ADR-0081 item 7: turning the share card off (or back to its starting setting, off)
        // revokes the live link in this same transaction, so turning it on again never brings an
        // old link back.
        if (key === "share_card" && text !== "on") {
          await revokeCardLink(tx, { candidateId: input.candidateId, reason: "feature_off" });
        }
        span.setAttribute("northstar.features.saved", saved);
        return { ok: true as const, value: { saved } };
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters.
    throw new Error("features.setting_set failed");
  }
}

// Stores every setting of one autonomy preset (NS-351 slice 2) in one transaction: each changed
// key its own row and `features.setting_changed`, then one `features.preset_chosen` (the preset's
// key and how many settings changed; feed "You chose “I approve each one”"). Choosing the preset already
// in place stores nothing. A preset never touches the auto-approve rule or any safety switch.
export async function setFeaturePreset(
  db: Db,
  input: { candidateId: CandidateId; preset: string },
): Promise<
  | { ok: true; value: { changed: number } }
  | { ok: false; error: { kind: "InvalidPreset"; preset: string } }
> {
  const { preset } = input;
  if (!isAutonomyPreset(preset)) return { ok: false, error: { kind: "InvalidPreset", preset } };
  try {
    return await inSpan("features.preset_set", { "northstar.features.preset": preset }, (span) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
        let changed = 0;
        for (const key of PRESET_KEYS) {
          const text = encodeFeatureValue(FEATURE_SPECS[key], PRESET_VALUES[preset][key]);
          // The catalog accepts every preset value (a domain test holds it); never store a null.
          if (text === null) throw new Error("preset value refused by its catalog entry");
          if (await writeOne(tx, span, input.candidateId, key, text)) changed += 1;
        }
        span.setAttribute("northstar.features.changed", changed);
        if (changed === 0) return { ok: true as const, value: { changed } };
        // The newest row written names the choice, so a replay can't store a second event.
        const [last] = await tx
          .select({ id: featureSetting.id, createdAt: featureSetting.createdAt })
          .from(featureSetting)
          .where(eq(featureSetting.candidateId, input.candidateId))
          .orderBy(desc(featureSetting.position))
          .limit(1);
        if (!last) throw new Error("feature_setting row missing after a preset write");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `feature_setting:${last.id}`,
          type: "features.preset_chosen",
          actor: "user",
          reason: PRESET_CHOSEN_WORDS[preset],
          payload: { preset, changed },
          idempotencyKey: `feature_preset:${last.id}`,
          at: last.createdAt,
        });
        return { ok: true as const, value: { changed } };
      }),
    );
  } catch {
    throw new Error("features.preset_set failed");
  }
}
