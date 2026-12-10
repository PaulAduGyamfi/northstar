import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { storedFile } from "./file-schema.js";
import { application, candidate } from "./schema.js";

// Cover letters Northstar drafted (NS-390 slice 3): one per application whose form requires a
// cover letter upload, when Paul has no letter of his own. The checked draft (every body sentence
// cites his stories or resume lines) and the PDF a package sends, which Paul sees in To approve
// before anything goes out. Append-only (migration trigger), written only through
// cover-letter-draft-write.ts. The text is drafted from Paul's stories and atoms: it stays in this
// table, never in an event, span or log.

export const coverLetter = pgTable(
  "cover_letter",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    applicationId: uuid("application_id").notNull(),
    // The rendered PDF, a stored_file row of the candidate's own.
    pdfSha256: text("pdf_sha256").notNull(),
    // The checked body as the route answered it (paragraphs of cited sentences, follow-ups).
    draft: jsonb("draft").$type<unknown>().notNull(),
    // The whole framed letter as text, paragraphs split by a blank line.
    letterText: text("letter_text").notNull(),
    // The story and atom ids the route was given.
    evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull(),
    // The route's prompt version (`cover-letter/vN`).
    promptVersion: text("prompt_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One drafted letter per application, ever: a rerun reuses it, never pays for another.
    unique("cover_letter_application_unique").on(t.candidateId, t.applicationId),
    foreignKey({
      name: "cover_letter_application_same_candidate_fk",
      columns: [t.applicationId, t.candidateId],
      foreignColumns: [application.id, application.candidateId],
    }),
    foreignKey({
      name: "cover_letter_pdf_same_candidate_fk",
      columns: [t.candidateId, t.pdfSha256],
      foreignColumns: [storedFile.candidateId, storedFile.sha256],
    }),
    check("cover_letter_sha256_shape", sql`${t.pdfSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "cover_letter_text_shape",
      sql`char_length(${t.letterText}) between 1 and 20000 and ${t.letterText} !~ '[\\x01-\\x09\\x0b-\\x1f\\x7f]'`,
    ),
    check(
      "cover_letter_json_shape",
      sql`jsonb_typeof(${t.draft}) = 'object' and jsonb_typeof(${t.evidenceIds}) = 'array'`,
    ),
    check("cover_letter_prompt_shape", sql`${t.promptVersion} ~ '^v[0-9]{1,4}$'`),
  ],
);
