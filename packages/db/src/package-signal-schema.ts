import { pgTable, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// Mutable pagination state, not a delivery acknowledgement. Cycling revisits every decision.
export const packageSignalCursor = pgTable("package_signal_cursor", {
  candidateId: uuid("candidate_id")
    .primaryKey()
    .references(() => candidate.id),
  lastRequestId: uuid("last_request_id"),
});
