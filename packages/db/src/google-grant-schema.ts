import { sql } from "drizzle-orm";
import { check, customType, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// The stored, read-only Google grant (NS-320, ADR-0040). Write it only through
// google-grant-write.ts. `google_grant` holds the sealed refresh token: one row per candidate,
// deleted on Disconnect (not append-only, so the sealed copy can really go). Sealing and opening
// happen in packages/gateways, the only code that holds the master key. `google_grant_event`
// keeps what happened to grants and is append-only (migration 0124).

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

// The two read scopes a stored grant may hold, in this order, and nothing else (ADR-0040 item 1).
export const GOOGLE_READ_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

// A SHA-256 fingerprint of the master key, in hex (as in vault-schema.ts).
const KEY_ID_PATTERN = "^[0-9a-f]{64}$";

export const googleGrant = pgTable(
  "google_grant",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    // Which master key wrapped the data key, then the envelope's parts (AES-256-GCM).
    masterKeyId: text("master_key_id").notNull(),
    wrappedKeyIv: bytea("wrapped_key_iv").notNull(),
    wrappedKey: bytea("wrapped_key").notNull(),
    wrappedKeyTag: bytea("wrapped_key_tag").notNull(),
    iv: bytea("iv").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    tag: bytea("tag").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One grant per candidate: reconnecting replaces it.
    unique("google_grant_one_per_candidate").on(t.candidateId),
    check(
      "google_grant_master_key_id_valid",
      sql`${t.masterKeyId} ~ ${sql.raw(`'${KEY_ID_PATTERN}'`)}`,
    ),
    check(
      "google_grant_sizes",
      sql`octet_length(${t.wrappedKeyIv}) = 12 and octet_length(${t.iv}) = 12
        and octet_length(${t.wrappedKeyTag}) = 16 and octet_length(${t.tag}) = 16
        and octet_length(${t.wrappedKey}) = 32
        and octet_length(${t.ciphertext}) between 1 and 2048`,
    ),
  ],
);

// What happened to a grant. `grant_id` names the grant it was about, with no foreign key: the
// grant row is deleted on Disconnect and its history stays.
export const GOOGLE_GRANT_EVENT_KINDS = [
  "connected",
  "disconnected",
  "revoke_failed",
  "broken",
] as const;
export type GoogleGrantEventKind = (typeof GOOGLE_GRANT_EVENT_KINDS)[number];

export const googleGrantEvent = pgTable(
  "google_grant_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    grantId: uuid("grant_id").notNull(),
    kind: text("kind").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "google_grant_event_kind_valid",
      sql`${t.kind} in (${sql.raw(GOOGLE_GRANT_EVENT_KINDS.map((k) => `'${k}'`).join(", "))})`,
    ),
  ],
);
