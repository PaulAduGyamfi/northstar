import { pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { candidate } from "./schema.js";

// The board-poll lease (NS-356): one row per candidate, naming the pass that may read boards now
// and until when. State, not history: taken, renewed and released in place, like worker_heartbeat.
export const boardPollLease = pgTable("board_poll_lease", {
  candidateId: uuid("candidate_id")
    .primaryKey()
    .references(() => candidate.id),
  // A random id per pass (pollDue makes it), never a process or host name.
  holder: uuid("holder").notNull(),
  // The database's clock; a lease past it is free to take.
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
