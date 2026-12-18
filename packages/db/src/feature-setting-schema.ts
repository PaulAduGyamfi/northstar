import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Paul's feature settings (NS-319, ADR-0035): one row per change of one setting, the newest per
// key current. A null value means "back to the starting setting" (the environment's value, else
// the code's default). Append-only (migration trigger), written only through
// feature-setting-write.ts. The key list equals FEATURE_KEYS in packages/domain (a test holds it).
export const featureSetting = pgTable(
  "feature_setting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Orders changes even when two land in the same instant.
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    key: text("key").notNull(),
    // "on" / "off", a whole number, or hundredths as "0.NN"; null for the starting setting.
    value: text("value"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("feature_setting_position_unique").on(t.position),
    // The newest row per key is read on every worker pass.
    index("feature_setting_candidate_key_idx").on(t.candidateId, t.key, t.position),
    check(
      "feature_setting_key_known",
      sql`${t.key} IN ('job_pipeline', 'queue_daily_cap', 'apply_browser', 'answer_drafts',
        'recruiter_extract', 'recruiter_replies', 'follow_up_nudges', 'job_embeddings',
        'duplicate_threshold', 'board_poll', 'discovery_seed', 'cover_letters', 'share_card')`,
    ),
    // The shapes encodeFeatureValue writes; the code checks each key's own kind and bounds.
    check(
      "feature_setting_value_shape",
      sql`${t.value} IS NULL OR ${t.value} ~ '^(on|off|[0-9]{1,2}|0\\.[0-9]{2})$'`,
    ),
  ],
);
