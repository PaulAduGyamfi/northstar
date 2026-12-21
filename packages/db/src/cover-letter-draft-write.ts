import type { CandidateId } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { coverLetter } from "./cover-letter-schema.js";
import type { Db } from "./db.js";
import { storedFile } from "./file-schema.js";
import { storeFileIn } from "./file-write.js";
import { hasProviderText } from "./provider-text.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, job } from "./schema.js";

// Cover letters Northstar drafted (NS-390 slice 3): stored once per application, read by the
// package's inputs when Paul has no letter of his own. The letter is drafted from Paul's stories
// and resume lines: never its text in an event, span or error.
export const COVER_LETTER_DRAFTED = "cover_letter.drafted";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROMPT_VERSION = /^v[0-9]{1,4}$/;

export type DraftedCoverLetterInput = {
  candidateId: CandidateId;
  applicationId: string;
  // The checked body as the route answered it.
  draft: Record<string, unknown>;
  // The whole framed letter (coverLetterText).
  letterText: string;
  evidenceIds: readonly string[];
  promptVersion: string;
  // The rendered PDF (renderCoverLetterPdf).
  pdf: Uint8Array;
  now?: Date;
};

export type SavedCoverLetter = { saved: boolean; sha256: string };

// Stores the PDF, the letter and its `cover_letter.drafted` event in one transaction. An
// application that already has a drafted letter keeps it: nothing new is stored, and the stored
// one's hash comes back.
export async function saveDraftedCoverLetter(
  db: Db,
  input: DraftedCoverLetterInput,
): Promise<SavedCoverLetter> {
  if (!UUID.test(input.applicationId)) throw new Error("applicationId is not a uuid");
  if (!PROMPT_VERSION.test(input.promptVersion)) throw new Error("promptVersion is malformed");
  try {
    return await inSpan("cover_letter.save", {}, (span) =>
      db.transaction(async (tx) => {
        // The application's row lock: two runs at once store one letter, never two.
        const [app] = await tx
          .select({ id: application.id, jobId: application.jobId })
          .from(application)
          .where(
            and(
              eq(application.id, input.applicationId),
              eq(application.candidateId, input.candidateId),
            ),
          )
          .for("update");
        if (!app) throw new Error("application not found");
        const existing = await draftedRow(tx, input.candidateId, input.applicationId);
        if (existing !== null) {
          span.setAttribute("northstar.cover_letter.saved", false);
          return { saved: false, sha256: existing };
        }
        // The model's follow-ups may quote the posting's requirements: a job whose text a
        // job-data provider supplied keeps none (NS-537), as the row is append-only.
        const draft =
          Array.isArray(input.draft.followUps) &&
          (await hasProviderText(tx, input.candidateId, app.jobId))
            ? { ...input.draft, followUps: [] }
            : input.draft;
        const file = await storeFileIn(tx, {
          candidateId: input.candidateId,
          bytes: input.pdf,
          contentType: "application/pdf",
        });
        const [row] = await tx
          .insert(coverLetter)
          .values({
            candidateId: input.candidateId,
            applicationId: input.applicationId,
            pdfSha256: file.sha256,
            draft,
            letterText: input.letterText,
            evidenceIds: [...input.evidenceIds],
            promptVersion: input.promptVersion,
          })
          .returning({ id: coverLetter.id });
        if (!row) throw new Error("cover_letter insert returned nothing");
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `application:${input.applicationId}`,
          type: COVER_LETTER_DRAFTED,
          actor: "system",
          // Fixed words only: never the letter's text, the job or the company.
          reason: "Northstar wrote a cover letter from your stories. Read it before you approve",
          payload: { applicationId: input.applicationId, coverLetterId: row.id },
          idempotencyKey: `${COVER_LETTER_DRAFTED}:${input.applicationId}`,
          at: input.now ?? new Date(),
        });
        span.setAttribute("northstar.cover_letter.saved", true);
        return { saved: true, sha256: file.sha256 };
      }),
    );
  } catch {
    // A fresh error with no cause: the driver's message can quote the letter.
    throw new Error("cover_letter.save failed");
  }
}

async function draftedRow(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ sha256: coverLetter.pdfSha256 })
    .from(coverLetter)
    .where(
      and(eq(coverLetter.candidateId, candidateId), eq(coverLetter.applicationId, applicationId)),
    );
  return row?.sha256 ?? null;
}

// The application's drafted letter's PDF SHA-256, only while its file is stored as the
// candidate's own; null when it has none.
export async function readDraftedCoverLetterSha(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<string | null> {
  if (!UUID.test(applicationId)) return null;
  const sha = await draftedRow(db, candidateId, applicationId);
  if (sha === null) return null;
  // Whether the file is there, without loading its bytes on every package read.
  const [file] = await db
    .select({ id: storedFile.id })
    .from(storedFile)
    .where(and(eq(storedFile.candidateId, candidateId), eq(storedFile.sha256, sha)));
  return file ? sha : null;
}

// The drafted letters' SHA-256s for these applications, by application id (the Queue's cards).
export async function readDraftedCoverLetterShas(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = applicationIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ applicationId: coverLetter.applicationId, sha256: coverLetter.pdfSha256 })
    .from(coverLetter)
    .where(and(eq(coverLetter.candidateId, candidateId), inArray(coverLetter.applicationId, ids)));
  return new Map(rows.map((r) => [r.applicationId, r.sha256]));
}

// What a drafted letter is written for (read-only): the job's stored title and requirement lines
// (employer text, untrusted: the route reads it as data and the frame checks the title), for the
// candidate's own application. Null when there is no such application.
export async function readCoverLetterTarget(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ title: string | null; requirements: string[]; description: string | null } | null> {
  if (!UUID.test(applicationId)) return null;
  const [row] = await db
    .select({ title: job.title, requirements: job.requirements, description: job.description })
    .from(application)
    .innerJoin(job, and(eq(job.id, application.jobId), eq(job.candidateId, candidateId)))
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  // The description too: a board that gives only plain text has no requirement lines, and the
  // caller reads them from its requirements list as scoring does.
  return row
    ? { title: row.title ?? null, requirements: row.requirements, description: row.description }
    : null;
}
