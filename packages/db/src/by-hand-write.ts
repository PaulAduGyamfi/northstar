import { ApplicationId, type CandidateId, err, ok, type Result } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { application } from "./schema.js";
import { readUsableTailoredResume } from "./tailor-usable.js";
import { transitionApplication } from "./transition-application.js";

// Jobs Paul applies to himself (NS-393 slice 2): Google careers, Deloitte and Apple, which Northstar
// never opens. Their application stops at the package step with `apply_by_hand`; Paul signs in,
// fills the form and presses Submit, then says so here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One key per application: a double click, or a second tab, moves it once.
export const appliedByHandKey = (applicationId: string) =>
  `application:${applicationId}:applied_by_hand`;

export type AppliedByHandRefusal =
  // Not this candidate's application, or no such one.
  | { kind: "NotFound" }
  // It isn't waiting for Paul to apply himself: Northstar is still preparing it, or it moved on.
  | { kind: "NotWaiting" };

// Paul's "I applied": queued → submitted by `user`, as a handoff (he sent it), with reason code
// `applied_by_hand`. transitionApplication checks, in the move's own transaction, that the
// application's newest stop is `apply_by_hand`. A repeat answers the first move.
export async function markAppliedByHand(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Result<{ replayed: boolean }, AppliedByHandRefusal>> {
  if (!UUID.test(applicationId)) return err({ kind: "NotFound" });
  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: ApplicationId.parse(applicationId),
    from: "queued",
    to: "submitted",
    actor: "user",
    reason: "You applied on the job site yourself",
    inputsSummary: "",
    links: [],
    idempotencyKey: appliedByHandKey(applicationId),
    submittedVia: "handoff",
    reasonCode: "applied_by_hand",
  });
  if (moved.ok) return ok({ replayed: moved.value.replayed });
  if (moved.error.kind === "NotFound") return err({ kind: "NotFound" });
  // StaleStatus (moved on) or NotAppliedByHand (no such stop): either way, an application that
  // isn't this candidate's is NotFound, never told apart from a missing one.
  const [row] = await db
    .select({ id: application.id })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  return err({ kind: row ? "NotWaiting" : "NotFound" });
}

// The usable tailored resume's PDF for one of the candidate's applications, for Paul to upload
// on the job site himself. Read-only; null when there is no such application or no PDF yet.
export async function readApplicationResumePdf(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Uint8Array | null> {
  return (await readApplicationResume(db, candidateId, applicationId))?.bytes ?? null;
}

// The same PDF with the hash its tailored version names (NS-523, ADR-0083), so a caller can hash
// the bytes again against it. Read-only; null as above.
export async function readApplicationResume(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<{ bytes: Uint8Array; pdfSha256: string } | null> {
  if (!UUID.test(applicationId)) return null;
  const [app] = await db
    .select({ jobId: application.jobId })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  if (!app) return null;
  // Only a usable version (NS-403): never one that failed its check or came from an old import.
  const usable = await readUsableTailoredResume(db, candidateId, app.jobId);
  if (usable.kind !== "usable") return null;
  const bytes = await readStoredFile(db, candidateId, usable.pdfSha256);
  return bytes === null ? null : { bytes, pdfSha256: usable.pdfSha256 };
}
