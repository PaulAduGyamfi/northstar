import {
  DIAGNOSTIC_OUTCOMES,
  DIAGNOSTIC_STEPS,
  MAX_DIAGNOSTIC_SCREENSHOT_BYTES,
  MAX_TRACE_STEPS,
  NEEDS_HUMAN_REASONS,
  SUBMISSION_ATS,
  type SubmissionTrace,
} from "@northstar/domain";
import { sql } from "drizzle-orm";
import {
  check,
  customType,
  foreignKey,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalDecision } from "./approval-schema.js";
import { application, candidate } from "./schema.js";

// The Apply Gateway's ledger (NS-120, APPLY-007/008/009). Write it only through apply-write.ts.
// Times come from the database clock (northstar_gate_now(), the Approval Gate's), never a caller.

// Constants from @northstar/domain, so sql.raw builds no SQL from input.
// The deterministic ATSs and, since NS-316 slice 6, `generic` (the general filler).
const atsList = sql.raw(SUBMISSION_ATS.map((a) => `'${a}'`).join(", "));
const reasonList = sql.raw(NEEDS_HUMAN_REASONS.map((r) => `'${r}'`).join(", "));
// A jsonpath filter that matches any step whose code isn't a fixed one (NS-358).
const stepCodes = DIAGNOSTIC_STEPS.map((c) => `@.step == "${c}"`).join(" || ");
const outcomeCodes = DIAGNOSTIC_OUTCOMES.map((c) => `@.outcome == "${c}"`).join(" || ");
// Lax mode unwraps arrays for comparisons, so each value's own type is checked too (`.type()` is
// never unwrapped), and a key other than the two refuses the step: no free text rides along.
const badStep = sql.raw(
  `'$[*] ? (@.type() != "object" || @.step.type() != "string" || @.outcome.type() != "string" || exists(@.keyvalue() ? (@.key != "step" && @.key != "outcome")) || !(${stepCodes}) || !(${outcomeCodes}))'`,
);

export const SUBMISSION_STATUSES = ["in_progress", "submitted", "needs_human"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

// One attempt to submit one application. Claimed before the browser does anything, so a crash
// leaves an in_progress row that is never retried blindly. A trigger (migration 0023) lets only
// an in_progress row change, once, to submitted or needs_human, and refuses deletes.
export const applySubmission = pgTable(
  "apply_submission",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => application.id),
    // The Gate decision that authorized it (ADR-0002 item 3, APR-004).
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => approvalDecision.id),
    ats: text("ats").notNull(),
    // `<ats>:<postingId>`: the requisition (APPLY-009).
    requisitionKey: text("requisition_key").notNull(),
    // `application:<id>:submit` (RES-006).
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull(),
    // Set only when status is needs_human: a code from NEEDS_HUMAN_REASONS.
    reason: text("reason"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("apply_submission_idempotency_unique").on(t.candidateId, t.idempotencyKey),
    // Never the same requisition twice, whatever source or job it came through (APPLY-009).
    unique("apply_submission_requisition_unique").on(t.candidateId, t.requisitionKey),
    // One live submission per application: since NS-322 slice 3d-2c (migration 0141) a trigger
    // (`apply_submission_one_per_application`), which lets a new round in only when every earlier
    // row is an account step's stop Paul finished (it sent nothing). A plain unique key can't.
    // One claim per approval decision: a decision whose run an account step stopped is spent, and
    // the next round needs its own approval (ADR-0039 item 7, NS-322 slice 3d-2c).
    unique("apply_submission_decision_unique").on(t.candidateId, t.decisionId),
    // For composite foreign keys that keep a claim within its candidate (NS-322: an account's
    // claim id on tenant_account_status).
    unique("apply_submission_id_candidate_unique").on(t.id, t.candidateId),
    // The application belongs to the same candidate (NS-177, Q-02): the single-column reference
    // above alone would accept another candidate's application.
    foreignKey({
      name: "apply_submission_application_same_candidate_fk",
      columns: [t.applicationId, t.candidateId],
      foreignColumns: [application.id, application.candidateId],
    }),
    // One submission at a time per ATS (APPLY-007).
    uniqueIndex("apply_submission_one_in_progress_per_ats")
      .on(t.candidateId, t.ats)
      .where(sql`${t.status} = 'in_progress'`),
    check("apply_submission_ats_valid", sql`${t.ats} in (${atsList})`),
    check(
      "apply_submission_status_valid",
      sql`${t.status} in ('in_progress', 'submitted', 'needs_human')`,
    ),
    check(
      "apply_submission_reason_valid",
      sql`(${t.status} = 'needs_human' and ${t.reason} in (${reasonList}))
        or (${t.status} <> 'needs_human' and ${t.reason} is null)`,
    ),
    check(
      "apply_submission_finished",
      sql`(${t.status} = 'in_progress') = (${t.finishedAt} is null)`,
    ),
  ],
);

// Proof of submission (APPLY-008): the confirmation page as HTML and a screenshot, what was sent
// and with which resume. Append-only (migration 0023). It holds personal data (the field values),
// so it never leaves the database: events and spans carry its id and hashes only.
export const submissionProof = pgTable(
  "submission_proof",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => applySubmission.id),
    confirmationHtml: text("confirmation_html").notNull(),
    htmlSha256: text("html_sha256").notNull(),
    screenshotPng: bytea("screenshot_png").notNull(),
    screenshotSha256: text("screenshot_sha256").notNull(),
    // Exactly what was typed or chosen, by form field name.
    fieldValues: jsonb("field_values").$type<Record<string, string | string[]>>().notNull(),
    resumeSha256: text("resume_sha256").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("submission_proof_one_per_submission").on(t.submissionId),
    check("submission_proof_html_sha256_format", sql`${t.htmlSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "submission_proof_screenshot_sha256_format",
      sql`${t.screenshotSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check("submission_proof_resume_sha256_format", sql`${t.resumeSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

// What the browser saw when a submission stopped (NS-358, APPLY-006): the last page's screenshot
// (it can show Paul's typed details, so it stays here, like submission_proof's, and is never put
// in a log, span, event or the feed) and the steps reached as fixed codes. One per submission,
// written only by recordDiagnostic (apply-write.ts) after the ending. Append-only (migration
// trigger).
export const submissionDiagnostic = pgTable(
  "submission_diagnostic",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    submissionId: uuid("submission_id").notNull(),
    // The ending's reason code, the same as the submission's own.
    reason: text("reason").notNull(),
    // The steps reached, in order: `{ step, outcome }` codes only.
    steps: jsonb("steps").$type<SubmissionTrace["steps"]>().notNull(),
    // Null when none could be taken or it was over the limit.
    screenshotPng: bytea("screenshot_png"),
    screenshotSha256: text("screenshot_sha256"),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    // The submission is the candidate's own.
    foreignKey({
      name: "submission_diagnostic_submission_same_candidate_fk",
      columns: [t.submissionId, t.candidateId],
      foreignColumns: [applySubmission.id, applySubmission.candidateId],
    }),
    unique("submission_diagnostic_one_per_submission").on(t.submissionId),
    check("submission_diagnostic_reason_valid", sql`${t.reason} in (${reasonList})`),
    check(
      "submission_diagnostic_steps_codes",
      sql`jsonb_typeof(${t.steps}) = 'array'
        and jsonb_array_length(${t.steps}) <= ${sql.raw(String(MAX_TRACE_STEPS))}
        and not jsonb_path_exists(${t.steps}, ${badStep})`,
    ),
    check(
      "submission_diagnostic_screenshot_size",
      sql`octet_length(${t.screenshotPng}) <= ${sql.raw(String(MAX_DIAGNOSTIC_SCREENSHOT_BYTES))}`,
    ),
    // A screenshot and its hash come together, the hash its own.
    check(
      "submission_diagnostic_screenshot_sha256",
      sql`(${t.screenshotPng} is null and ${t.screenshotSha256} is null)
        or (${t.screenshotSha256} = encode(sha256(${t.screenshotPng}), 'hex'))`,
    ),
  ],
);

// A submission that pressed submit, or may have (NS-389, APPLY-007): written right before the
// driver's press and never cleared, so a crash mid-press still counts toward the daily cap and
// the gap. A stop before the press (a challenge at open, a changed form) has no row and uses
// neither. Append-only (migration 0143). Rows the migration wrote for earlier submissions mean
// "may have pressed": their presses weren't recorded, and doubt counts.
export const applySubmissionPress = pgTable(
  "apply_submission_press",
  {
    submissionId: uuid("submission_id").primaryKey(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    pressedAt: timestamp("pressed_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    // The submission is the candidate's own.
    foreignKey({
      name: "apply_submission_press_submission_same_candidate_fk",
      columns: [t.submissionId, t.candidateId],
      foreignColumns: [applySubmission.id, applySubmission.candidateId],
    }),
  ],
);

// Sign-in attempts count toward pacing independently of final submission.
export const applyAccountPress = pgTable(
  "apply_account_press",
  {
    submissionId: uuid("submission_id").primaryKey(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    pressedAt: timestamp("pressed_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    // The submission is the candidate's own.
    foreignKey({
      name: "apply_account_press_submission_same_candidate_fk",
      columns: [t.submissionId, t.candidateId],
      foreignColumns: [applySubmission.id, applySubmission.candidateId],
    }),
  ],
);
