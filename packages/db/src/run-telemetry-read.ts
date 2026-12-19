import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import type { Db } from "./db.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { inSpan } from "./resilience-event.js";
import { domainEvent } from "./schema.js";

// The run-telemetry reader (NS-546, ADR-0087): the submission ledger's facts the telemetry rates are
// derived from, on read. Read-only and the candidate's own rows only. Codes, booleans and times only:
// never a URL, label, value or name. Nothing is stored (ADR-0087 item 1).

// At most this many attempts (and submitted applications) a read, as readApplicationHistories caps.
export const MAX_TELEMETRY_ROWS = 5000;

// One finished submission attempt.
export type TelemetryAttempt = {
  // The attempt's own ATS code (`SUBMISSION_ATS`).
  ats: string;
  status: "submitted" | "needs_human";
  // The needs_human reason code, or null for a submitted attempt.
  reason: string | null;
  // Submit was pressed, or may have been (an `apply_submission_press` row).
  pressed: boolean;
  // The handoff's outcome code when its handoff is closed, else null.
  handoffOutcome: string | null;
  startedAt: Date;
};

// One application that reached `submitted` in the window.
export type TelemetrySubmitted = {
  // `submittedVia` from its `application.submitted` event: auto, approved, handoff or by_hand.
  submittedVia: string | null;
  // Its newest attempt's ATS code, or null when Northstar never claimed it.
  ats: string | null;
  at: Date;
};

export type TelemetryRows = {
  attempts: TelemetryAttempt[];
  submitted: TelemetrySubmitted[];
  // More rows than MAX_TELEMETRY_ROWS existed in the window: the newest were kept.
  capped: boolean;
};

export async function readRunTelemetryRows(
  db: Db,
  candidateId: CandidateId,
  since: Date,
  // At most this many rows of each kind; tests pass a small one to show the cap.
  limit: number = MAX_TELEMETRY_ROWS,
): Promise<TelemetryRows> {
  return inSpan("db.funnel.telemetry_rows", {}, async (span) => {
    // Finished attempts in the window, but for a status conflict (nothing was attempted). One
    // more than the cap, to tell whether it was reached.
    const attempts = await db
      .select({
        ats: applySubmission.ats,
        status: applySubmission.status,
        reason: applySubmission.reason,
        pressed: sql<boolean>`${applySubmissionPress.submissionId} is not null`,
        handoffOutcome: applyHandoffDone.outcome,
        startedAt: applySubmission.startedAt,
      })
      .from(applySubmission)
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
      .where(
        and(
          eq(applySubmission.candidateId, candidateId),
          inArray(applySubmission.status, ["submitted", "needs_human"]),
          or(isNull(applySubmission.reason), ne(applySubmission.reason, "status_conflict")),
          gte(applySubmission.startedAt, since),
        ),
      )
      .orderBy(desc(applySubmission.startedAt), desc(applySubmission.id))
      .limit(limit + 1);

    // Applications whose move to `submitted` falls in the window, with how they went out.
    const moves = await db
      .select({
        aggregate: domainEvent.aggregate,
        via: sql<string | null>`${domainEvent.payload}->>'submittedVia'`,
        at: domainEvent.occurredAt,
      })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          // Reached `submitted`: a status move, or (Paul's "I applied outside Northstar") an
          // application created already submitted, as submissionTimes reads it.
          inArray(domainEvent.type, ["application.submitted", "application.created"]),
          sql`${domainEvent.payload}->>'to' = 'submitted'`,
          sql`${domainEvent.aggregate} like 'application:%'`,
          gte(domainEvent.occurredAt, since),
        ),
      )
      .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.position))
      .limit(limit + 1);
    // One per application: its newest move (a re-submission after a retry replaces the earlier).
    const newestMove = new Map<string, { via: string | null; at: Date }>();
    for (const m of moves) {
      const id = m.aggregate.slice("application:".length);
      if (!newestMove.has(id)) newestMove.set(id, { via: m.via, at: m.at });
    }

    // Each of those applications' newest attempt's ATS, whatever its status.
    const kept = [...newestMove.entries()].slice(0, limit);
    const ids = kept.map(([id]) => id);
    const atsOf = new Map<string, string>();
    if (ids.length > 0) {
      // One row per application, its newest attempt: at most as many rows as applications.
      const claims = await db
        .selectDistinctOn([applySubmission.applicationId], {
          applicationId: applySubmission.applicationId,
          ats: applySubmission.ats,
        })
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, candidateId),
            inArray(applySubmission.applicationId, ids),
          ),
        )
        .orderBy(
          applySubmission.applicationId,
          desc(applySubmission.startedAt),
          desc(applySubmission.id),
        );
      for (const c of claims) atsOf.set(c.applicationId, c.ats);
    }

    // Either read hit its limit: older rows may be missing, so say so.
    const capped = attempts.length > limit || moves.length > limit;
    span.setAttribute("northstar.telemetry.attempts", Math.min(attempts.length, limit));
    span.setAttribute("northstar.telemetry.submitted", ids.length);
    span.setAttribute("northstar.telemetry.capped", capped);
    return {
      attempts: attempts.slice(0, limit).map((a) => ({
        ats: a.ats,
        status: a.status === "submitted" ? ("submitted" as const) : ("needs_human" as const),
        reason: a.reason,
        pressed: a.pressed === true,
        handoffOutcome: a.handoffOutcome,
        startedAt: a.startedAt,
      })),
      submitted: kept.map(([id, m]) => ({
        submittedVia: m.via,
        ats: atsOf.get(id) ?? null,
        at: m.at,
      })),
      capped,
    };
  });
}
