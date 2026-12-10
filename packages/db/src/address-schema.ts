import { sql } from "drizzle-orm";
import { bigint, check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Paul's postal address (NS-391, Paul's decision 5 on #817): one row per change, the newest
// current. Append-only (migration trigger), written only through address-write.ts. Paul's personal
// data: it stays in this table, never in an event, span or log.
export const profileAddress = pgTable(
  "profile_address",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Orders changes even when two land in the same instant.
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    country: text("country").notNull(),
    addressLine1: text("address_line_1").notNull(),
    addressLine2: text("address_line_2"),
    city: text("city").notNull(),
    region: text("region").notNull(),
    postalCode: text("postal_code").notNull(),
    county: text("county"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("profile_address_position_unique").on(t.position),
    // The same bounds as PostalAddress (packages/domain).
    check("profile_address_country_shape", sql`char_length(${t.country}) BETWEEN 1 AND 100`),
    check("profile_address_line_1_shape", sql`char_length(${t.addressLine1}) BETWEEN 1 AND 200`),
    check(
      "profile_address_line_2_shape",
      sql`${t.addressLine2} IS NULL OR char_length(${t.addressLine2}) BETWEEN 1 AND 200`,
    ),
    check("profile_address_city_shape", sql`char_length(${t.city}) BETWEEN 1 AND 100`),
    check("profile_address_region_shape", sql`char_length(${t.region}) BETWEEN 1 AND 100`),
    check("profile_address_postal_code_shape", sql`char_length(${t.postalCode}) BETWEEN 1 AND 20`),
    check(
      "profile_address_county_shape",
      sql`${t.county} IS NULL OR char_length(${t.county}) BETWEEN 1 AND 100`,
    ),
    // No control characters: these go onto forms as they are.
    check(
      "profile_address_no_control_chars",
      sql`(${t.country} || ${t.addressLine1} || coalesce(${t.addressLine2}, '') || ${t.city} || ${t.region} || ${t.postalCode} || coalesce(${t.county}, '')) !~ '[[:cntrl:]]'`,
    ),
  ],
);
