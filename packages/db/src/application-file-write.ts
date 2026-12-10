import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { storeFileIn } from "./file-write.js";
import { jobForm } from "./job-form-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";

// A file Paul adds for one application's upload field (#794 item 11): the transcript or work
// sample a form requires besides the resume and cover letter, which Northstar never has. No table
// of its own, as for his cover letter (NS-390): the bytes go in stored_file (PDF only, the
// database checks the hash is the bytes' own), and each file is a `package.file_added` event on
// the application with the field's name, the file's SHA-256 and its size. The newest event per
// field is current. The file is Paul's data: never its bytes, text or name in an event, span or
// error.
export const APPLICATION_FILE_ADDED = "package.file_added";

// The form's own fields the Greenhouse adapter fills itself, as `packages/pipeline`'s form reader
// lists them (`RESUME_FIELDS`, `COVER_LETTER_FIELDS` in its form.ts; change both together): never
// a field for an extra file.
const NOT_EXTRA = new Set(["resume", "resume_text", "cover_letter", "cover_letter_text"]);
// A field name as the form names it, and a file's hash.
const FIELD = /^[A-Za-z0-9_[\]-]{1,200}$/;
const SHA256 = /^[0-9a-f]{64}$/;
// Statuses where the package is still being made. Not once it waits in To approve: a file added
// then would never reach the package Paul approves, and the old one would go out.
const OPEN = new Set(["queued", "package_ready"]);

export type ApplicationFile = { sha256: string; byteSize: number; addedAt: Date };

// The upload fields Paul can add a file for: the job's newest stored form's file fields other than
// the resume and cover letter, in the form's order. Required ones are what stop a package.
export function extraFileFields(
  questions: readonly { fieldName: string; kind: string; required: boolean; label: string }[],
): { fieldName: string; label: string; required: boolean }[] {
  return questions
    .filter((q) => q.kind === "file" && !NOT_EXTRA.has(q.fieldName) && FIELD.test(q.fieldName))
    .map((q) => ({ fieldName: q.fieldName, label: q.label, required: q.required }));
}

// The current file per field for one application, as Paul added them. Only what this file writes
// counts: his own act, on that application's aggregate. A malformed payload reads as no file.
export async function readApplicationFiles(
  db: Pick<Db, "select">,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Map<string, ApplicationFile>> {
  const rows = await db
    .select({ payload: domainEvent.payload, at: domainEvent.occurredAt })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, APPLICATION_FILE_ADDED),
        eq(domainEvent.actor, "user"),
        eq(domainEvent.aggregate, `application:${applicationId}`),
      ),
    )
    // Oldest first, so a newer file for the same field replaces an older one.
    .orderBy(asc(domainEvent.position));
  const files = new Map<string, ApplicationFile>();
  for (const row of rows) {
    const p = (row.payload ?? {}) as { fieldName?: unknown; sha256?: unknown; byteSize?: unknown };
    if (typeof p.fieldName !== "string" || !FIELD.test(p.fieldName)) continue;
    if (typeof p.sha256 !== "string" || !SHA256.test(p.sha256)) continue;
    if (typeof p.byteSize !== "number" || !Number.isInteger(p.byteSize)) continue;
    files.set(p.fieldName, { sha256: p.sha256, byteSize: p.byteSize, addedAt: row.at });
  }
  return files;
}

export type SetApplicationFileRefusal =
  // No such application of this candidate's.
  | "not_found"
  // Its package waits for Paul, is being sent, went out or closed: a file added now would change
  // nothing.
  | "not_open"
  // The job's stored form has no such upload field (or it is the resume or cover letter's).
  | "no_such_field";

// Stores the PDF and makes it the field's file for this application, in one transaction. The same
// file as the field's current one stores nothing new. The caller has checked it is a PDF; the
// database checks its size and type again. The application's row is locked, so the status read is
// the one the file is added under.
export async function setApplicationFile(
  db: Db,
  input: {
    candidateId: CandidateId;
    applicationId: string;
    fieldName: string;
    bytes: Uint8Array;
    now?: Date;
  },
): Promise<
  { ok: true; saved: boolean; sha256: string } | { ok: false; reason: SetApplicationFileRefusal }
> {
  try {
    return await inSpan("package.file_added", {}, async (span) => {
      const result = await db.transaction(async (tx) => {
        const [app] = await tx
          .select({ status: application.status, jobId: application.jobId })
          .from(application)
          .where(
            and(
              eq(application.id, input.applicationId),
              eq(application.candidateId, input.candidateId),
            ),
          )
          .for("update");
        if (!app) return { ok: false, reason: "not_found" } as const;
        if (!OPEN.has(app.status)) return { ok: false, reason: "not_open" } as const;
        const [form] = await tx
          .select({ ats: jobForm.ats, questions: jobForm.questions })
          .from(jobForm)
          .where(and(eq(jobForm.candidateId, input.candidateId), eq(jobForm.jobId, app.jobId)))
          .orderBy(desc(jobForm.position))
          .limit(1);
        const fields = extraFileFields(form?.ats === "greenhouse" ? form.questions : []);
        if (!fields.some((f) => f.fieldName === input.fieldName)) {
          return { ok: false, reason: "no_such_field" } as const;
        }
        const file = await storeFileIn(tx, {
          candidateId: input.candidateId,
          bytes: input.bytes,
          contentType: "application/pdf",
        });
        const current = (
          await readApplicationFiles(tx, input.candidateId, input.applicationId)
        ).get(input.fieldName);
        if (current?.sha256 === file.sha256) {
          return { ok: true, saved: false, sha256: file.sha256 } as const;
        }
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `application:${input.applicationId}`,
          type: APPLICATION_FILE_ADDED,
          actor: "user",
          // Fixed words only: never the file's text, name or the form's label.
          reason: "You added a file the job asks for",
          payload: { fieldName: input.fieldName, sha256: file.sha256, byteSize: file.byteSize },
          idempotencyKey: `${APPLICATION_FILE_ADDED}:${randomUUID()}`,
          at: input.now ?? new Date(),
        });
        return { ok: true, saved: true, sha256: file.sha256 } as const;
      });
      span.setAttribute(
        "northstar.package.file_added",
        result.ok ? String(result.saved) : result.reason,
      );
      return result;
    });
  } catch {
    // A fresh error with no cause: the driver's message can quote the bytes.
    throw new Error("package.file_added failed");
  }
}
