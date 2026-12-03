import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import { applySubmission, submissionProof } from "./apply-schema.js";
import { approvalDecision } from "./approval-schema.js";
import type { Db } from "./db.js";
import { inSpan } from "./resilience-event.js";

// What Northstar actually sent for one application (NS-327, APPLY-008, DSH-006): the Apply
// Gateway's finished submission and its proof, read-only and candidate-scoped. The proof holds
// Paul's answers and the employer's confirmation page: only the API's `GET /applications/sent`
// reads this, and builds its answer field by field. Never put any of it in an event, span or log.

export type SentApplication = {
  ats: string;
  sentAt: Date;
  // Who approved it: Paul, or one of his auto-approval rules.
  approvedBy: "user" | "policy";
  // The approved request, for the resume preview and the package's answer labels.
  requestId: string;
  // The confirmation page as the browser saw it: the employer's HTML, untrusted.
  confirmationHtml: string;
  // Exactly what was typed or chosen, by form field name.
  fieldValues: Record<string, string | string[]>;
  // Whether the resume sent is the one the approved package named (null when no package is stored
  // behind the request).
  sameResume: boolean | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Null when Northstar never sent this application: no submission that finished `submitted`
// (Paul's own "I submitted it" leaves none), another candidate's, or a malformed id.
export async function readSentApplication(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<SentApplication | null> {
  if (!UUID.test(applicationId)) return null;
  return inSpan("db.apply.sent_read", {}, async () => {
    const [row] = await db
      .select({
        ats: applySubmission.ats,
        sentAt: applySubmission.finishedAt,
        decidedBy: approvalDecision.decidedBy,
        requestId: approvalDecision.requestId,
        confirmationHtml: submissionProof.confirmationHtml,
        fieldValues: submissionProof.fieldValues,
        resumeSha256: submissionProof.resumeSha256,
      })
      .from(applySubmission)
      .innerJoin(
        submissionProof,
        and(
          eq(submissionProof.submissionId, applySubmission.id),
          eq(submissionProof.candidateId, candidateId),
        ),
      )
      .innerJoin(
        approvalDecision,
        and(
          eq(approvalDecision.id, applySubmission.decisionId),
          eq(approvalDecision.candidateId, candidateId),
        ),
      )
      .where(
        and(
          eq(applySubmission.candidateId, candidateId),
          eq(applySubmission.applicationId, applicationId),
          eq(applySubmission.status, "submitted"),
        ),
      );
    if (!row || row.sentAt === null) return null;
    const [stored] = await db
      .select({ package: applicationPackage.package })
      .from(applicationPackage)
      .where(
        and(
          eq(applicationPackage.candidateId, candidateId),
          eq(applicationPackage.requestId, row.requestId),
        ),
      );
    const parsed = stored ? parsePackage(stored.package) : null;
    return {
      ats: row.ats,
      sentAt: row.sentAt,
      approvedBy: row.decidedBy === "policy" ? "policy" : "user",
      requestId: row.requestId,
      confirmationHtml: row.confirmationHtml,
      fieldValues: row.fieldValues,
      sameResume: parsed?.ok ? parsed.value.resume.sha256 === row.resumeSha256 : null,
    };
  });
}
