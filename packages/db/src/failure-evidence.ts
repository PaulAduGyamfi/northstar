import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, count, desc, eq, gte } from "drizzle-orm";
import { applySubmission, applySubmissionPress, submissionDiagnostic } from "./apply-schema.js";
import type { Db } from "./db.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";

// The failure-evidence export (NS-550, ADR-0089): the facts about stopped submissions an engineer
// helping Paul may see, read now and never stored (retention option A). Read-only, the candidate's
// own rows only. This reader never SELECTS `screenshot_png` (Paul's pixels), `requisition_key` or
// `idempotency_key` (derived from the posting), or the application and decision ids: leaving a
// column out after reading it would be one refactor away from a leak (NS-537).

// At most this many stopped attempts a read (ADR-0089 item 3).
export const MAX_EVIDENCE_ROWS = 500;

// One `needs_human` attempt and what was recorded about its stop.
export type EvidenceRow = {
  // The submission's own id: the shaper hashes it and never passes it on.
  submissionId: string;
  ats: string;
  reason: string | null;
  // The diagnostic's step codes as stored (the shaper parses them), or null with no diagnostic.
  steps: unknown;
  // The screenshot's SHA-256 only, never its bytes.
  screenshotSha256: string | null;
  pressed: boolean;
  // The handoff's outcome code, `open` while it has none, or null with no handoff.
  handoffOutcome: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

export type EvidenceRows = {
  rows: EvidenceRow[];
  // Every stopped attempt in the window, however many were read.
  stoppedInWindow: number;
  // More than the limit existed: the newest were kept.
  capped: boolean;
};

export async function readFailureEvidenceRows(
  db: Db,
  candidateId: CandidateId,
  since: Date,
  // Tests pass a small one to show the cap.
  limit: number = MAX_EVIDENCE_ROWS,
): Promise<EvidenceRows> {
  return inSpan("db.funnel.failure_evidence_rows", {}, async (span) => {
    const stopped = and(
      eq(applySubmission.candidateId, candidateId),
      eq(applySubmission.status, "needs_human"),
      gte(applySubmission.startedAt, since),
    );
    const read = await db
      .select({
        submissionId: applySubmission.id,
        ats: applySubmission.ats,
        reason: applySubmission.reason,
        steps: submissionDiagnostic.steps,
        screenshotSha256: submissionDiagnostic.screenshotSha256,
        pressedId: applySubmissionPress.submissionId,
        handoffId: applyHandoff.id,
        handoffOutcome: applyHandoffDone.outcome,
        startedAt: applySubmission.startedAt,
        finishedAt: applySubmission.finishedAt,
      })
      .from(applySubmission)
      .leftJoin(
        submissionDiagnostic,
        and(
          eq(submissionDiagnostic.submissionId, applySubmission.id),
          eq(submissionDiagnostic.candidateId, candidateId),
        ),
      )
      .leftJoin(
        applySubmissionPress,
        and(
          eq(applySubmissionPress.submissionId, applySubmission.id),
          eq(applySubmissionPress.candidateId, candidateId),
        ),
      )
      .leftJoin(
        applyHandoff,
        and(
          eq(applyHandoff.submissionId, applySubmission.id),
          eq(applyHandoff.candidateId, candidateId),
        ),
      )
      .leftJoin(
        applyHandoffDone,
        and(
          eq(applyHandoffDone.handoffId, applyHandoff.id),
          eq(applyHandoffDone.candidateId, candidateId),
        ),
      )
      .where(stopped)
      .orderBy(desc(applySubmission.startedAt), desc(applySubmission.id))
      // One more than the cap, to tell whether it was reached.
      .limit(limit + 1);
    const [total] = await db.select({ n: count() }).from(applySubmission).where(stopped);
    const capped = read.length > limit;
    const rows = read.slice(0, limit).map((r) => ({
      submissionId: r.submissionId,
      ats: r.ats,
      reason: r.reason,
      steps: r.steps ?? null,
      screenshotSha256: r.screenshotSha256,
      pressed: r.pressedId !== null,
      handoffOutcome: r.handoffOutcome ?? (r.handoffId !== null ? "open" : null),
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
    }));
    span.setAttribute("northstar.evidence.rows", rows.length);
    span.setAttribute("northstar.evidence.capped", capped);
    return { rows, stoppedInWindow: Number(total?.n ?? 0), capped };
  });
}

// What one export was, for the feed: numbers and the bundle's hash only (ADR-0089 item 5).
export type EvidenceExport = {
  days: number;
  items: number;
  capped: boolean;
  bundleSha256: string;
};

const SHA256 = /^[0-9a-f]{64}$/;

// Records one export as `evidence.exported` by `user` on the candidate. Every export is its own
// event (a fresh key), so two exports show as two.
export async function recordEvidenceExport(
  db: Db,
  candidateId: CandidateId,
  done: EvidenceExport,
  at: Date,
): Promise<{ ok: true } | { ok: false; error: { kind: "InvalidInput" } }> {
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!whole(done.days) || !whole(done.items) || !SHA256.test(done.bundleSha256)) {
    return { ok: false, error: { kind: "InvalidInput" } };
  }
  return inSpan("db.funnel.evidence_export", {}, (span) =>
    db.transaction(async (tx) => {
      await appendEvent(tx, span, {
        candidateId,
        aggregate: `candidate:${candidateId}`,
        type: "evidence.exported",
        actor: "user",
        reason: "You downloaded the failure evidence for an engineer",
        payload: {
          days: done.days,
          items: done.items,
          capped: done.capped,
          bundleSha256: done.bundleSha256,
        },
        idempotencyKey: `candidate:${candidateId}:evidence_exported:${randomUUID()}`,
        at,
      });
      return { ok: true } as const;
    }),
  );
}
