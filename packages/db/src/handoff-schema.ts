import { sql } from "drizzle-orm";
import { check, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { applySubmission } from "./apply-schema.js";
import { candidate } from "./schema.js";

// Human handoffs (NS-121, APPLY-006, ACC-007). A submission the Apply Gateway stopped at a
// challenge (CAPTCHA, sign-in, MFA, account), or since NS-361 and NS-383 at any stop that needs
// Paul (HANDOFF_REASONS), becomes a handoff Paul finishes in his own browser (ADR-0003). Both tables are append-only (migration trigger); write them only through
// handoff-write.ts and recordNeedsHuman. The apply URL never goes into an event or span.

// `account_ready` (NS-322 slice 3d-2c): Paul finished an account step's handoff, so the
// application goes back to be prepared again (ADR-0039 item 7). Only finishAccountHandoff writes it.
// `retry` and `retry_not_sent` (NS-420, migration 0160): Paul sent a form's stop back to be
// prepared again. `retry` only when submit was never pressed (the form can't have gone out);
// `retry_not_sent` is his own word that it didn't go through after a press. Only retryHandoff
// writes them, and a trigger refuses either at the account stage, and `retry` after a press.
export const HANDOFF_OUTCOMES = [
  "submitted",
  "gave_up",
  "account_ready",
  "retry",
  "retry_not_sent",
  // NS-427: a verified confirmation email proved a pressed form went through.
  // A post-press challenge requires an independently checked tagged receipt (0179).
  "mail_confirmed",
] as const;
export type HandoffOutcome = (typeof HANDOFF_OUTCOMES)[number];

// Where the run stopped (NS-322 slice 3d-2c, ADR-0039 item 7): `account` for an account step,
// before the application form was opened, so nothing was sent; `form` for everything else. Only
// an `account` handoff may send the application back to be prepared.
export const HANDOFF_STAGES = ["form", "account"] as const;
export type HandoffStage = (typeof HANDOFF_STAGES)[number];

// One per stopped submission, written in the same transaction as its needs_human row.
export const applyHandoff = pgTable(
  "apply_handoff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => applySubmission.id),
    // The page Paul opens: the package's apply URL, https only (no javascript: or data: links).
    applyUrl: text("apply_url").notNull(),
    // Every handoff before this column was a form's.
    stage: text("stage").notNull().default("form"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("apply_handoff_one_per_submission").on(t.submissionId),
    check("apply_handoff_stage_valid", sql`${t.stage} in ('form', 'account')`),
    check("apply_handoff_url_https", sql`${t.applyUrl} ~ '^https://[^\\s]+$'`),
    check("apply_handoff_url_length", sql`length(${t.applyUrl}) <= 2048`),
  ],
);

// What Paul did, once per handoff.
export const applyHandoffDone = pgTable(
  "apply_handoff_done",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    handoffId: uuid("handoff_id")
      .notNull()
      .references(() => applyHandoff.id),
    outcome: text("outcome").notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("apply_handoff_done_once").on(t.handoffId),
    check(
      "apply_handoff_done_outcome_valid",
      sql`${t.outcome} in ('submitted', 'gave_up', 'account_ready', 'retry', 'retry_not_sent', 'mail_confirmed')`,
    ),
  ],
);

// One bounded historical mailbox search per stopped attempt. No addresses or Gmail text.
export const handoffReceiptScan = pgTable(
  "handoff_receipt_scan",
  {
    handoffId: uuid("handoff_id")
      .notNull()
      .references(() => applyHandoff.id),
    // The last examined Gmail id in ascending order, including skipped verification mail.
    through: text("through").notNull(),
    scannedAt: timestamp("scanned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.handoffId, t.through] }),
    check(
      "handoff_receipt_scan_progress",
      sql`${t.through} = 'done' or ${t.through} ~ '^[0-9a-f]{1,32}$'`,
    ),
  ],
);
