import { ApplicationId, type CandidateId, err, ok, type Result } from "@northstar/domain";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { application } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";
import { transitionApplication } from "./transition-application.js";

// Jobs Paul applies to himself (NS-393 slice 2): Google careers and Deloitte, which Northstar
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

// The newest tailored resume's PDF for one of the candidate's applications, for Paul to upload
// on the job site himself. Read-only; null when there is no such application or no PDF yet.
export async function readApplicationResumePdf(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<Uint8Array | null> {
  if (!UUID.test(applicationId)) return null;
  const [app] = await db
    .select({ jobId: application.jobId })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  if (!app) return null;
  const [newest] = await db
    .select({ pdfSha256: tailoredResume.pdfSha256 })
    .from(tailoredResume)
    .where(
      and(
        eq(tailoredResume.candidateId, candidateId),
        eq(tailoredResume.jobId, app.jobId),
        isNotNull(tailoredResume.pdfSha256),
      ),
    )
    .orderBy(desc(tailoredResume.version))
    .limit(1);
  if (!newest?.pdfSha256) return null;
  return readStoredFile(db, candidateId, newest.pdfSha256);
}
