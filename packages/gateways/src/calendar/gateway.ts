import type {
  PrepClaim,
  readPrepPlan,
  StoredPrepPlan,
  VerifyError,
  verifyApproval,
  withdrawApproval,
} from "@northstar/db";
import {
  type CandidateId,
  err,
  ok,
  prepEventId,
  prepPlanContentSha256,
  prepPlanSubject,
  type Result,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import type { CalendarWriteAccess } from "./access.js";
import { CalendarWriteError, type CalendarWriteGuard, CalendarWriteHeldBack } from "./errors.js";
import {
  CALENDAR_WRITE_DEPENDENCY,
  CALENDAR_WRITE_SUBSYSTEM,
  createCalendarWriteClient,
} from "./requests.js";

// The Calendar Gateway's writer (NS-241 slice 4, ADR-0031): an approved prep plan goes onto the
// Northstar calendar, each block once. It only inserts: Paul moves or removes a block himself.

const MAX_PREP_BLOCKS = 3;

// The type lives with the stored ledger (`packages/db`, `prep-ledger-write.ts`) so the two can't
// drift.
export type { PrepClaim };

export type CalendarPorts = {
  prepStillCurrent?: (candidateId: CandidateId, detectionId: string) => Promise<boolean>;
  readPrepPlan: (candidateId: CandidateId, requestId: string) => ReturnType<typeof readPrepPlan>;
  verifyApproval: (
    input: Parameters<typeof verifyApproval>[1],
  ) => ReturnType<typeof verifyApproval>;
  // Only ever by `gateway`, with the hash of the plan as it now stands (ADR-0031 item 4).
  withdrawApproval: (input: {
    candidateId: CandidateId;
    requestId: string;
    by: "gateway";
    newContentSha256: string;
  }) => ReturnType<typeof withdrawApproval>;
  // The ledger: claim before the first Google call, record after the last.
  claimPrepWrite: (
    candidateId: CandidateId,
    decisionId: string,
    round?: number,
  ) => Promise<PrepClaim>;
  recordPrepWrite: (
    candidateId: CandidateId,
    input: { decisionId: string; proposalId: string; blockCount: number },
  ) => Promise<void>;
  readNorthstarCalendar: (candidateId: CandidateId) => Promise<string | null>;
  forgetNorthstarCalendar?: (id: CandidateId, calendarId: string) => Promise<void>;
  saveNorthstarCalendar: (candidateId: CandidateId, calendarId: string) => Promise<void>;
  // The kill switch and breaker, scoped to the candidate.
  guard: (candidateId: CandidateId) => CalendarWriteGuard;
  // Until when the `calendar` breaker would refuse a call, read without asking (no probe taken),
  // or null. Asked before the claim, so an outage spends no claims (NS-428). Optional: unbound,
  // the guard alone holds the request back, after the claim.
  refusedUntil?: (candidateId: CandidateId, dependency: string) => Promise<Date | null>;
  // No fetch port: the requests carry the write token (as for the draft writer).
};

export type WritePrepInput = {
  candidateId: CandidateId;
  // The Gate's decision id the caller was handed; looked up, never trusted.
  decisionId: string;
  // The `prep_plan` request whose stored plan is written.
  requestId: string;
  // How many times Paul pressed Try again on this decision's letters: each starts a fresh claim
  // budget, so a write that ran out during an outage can go once Google answers (NS-428).
  round?: number;
};

export type PrepWritten =
  | { kind: "written"; created: number; existing: number }
  | { kind: "already_written"; blockCount: number }
  // ADR-0031 item 8: the grant lacks calendar.app.created.
  | { kind: "needs_human"; reason: "scope_missing" };

export type PrepRefusal =
  | { kind: "NotFound" }
  | { kind: "ContentMismatch" }
  // A reschedule changed the interview: the approval is withdrawn (when the Gate allowed it) and
  // nothing is written; the next run proposes for the new time.
  | { kind: "Rescheduled"; withdrawn: boolean }
  // Another run holds the candidate's write claim: come back at retryAt.
  | { kind: "InProgress"; retryAt: Date }
  // retryAt only for UndoWindowOpen: the window's end, when the caller comes back.
  | { kind: "NotApproved"; reason: VerifyError["kind"] | "RequestMismatch"; retryAt?: Date }
  | { kind: "HeldBack"; by: CalendarWriteHeldBack["by"]; what: string; retryAt: Date | null };

export async function writePrepPlan(
  ports: CalendarPorts,
  access: CalendarWriteAccess,
  input: WritePrepInput,
): Promise<Result<PrepWritten, PrepRefusal>> {
  const tracer = trace.getTracer("@northstar/gateways");
  return tracer.startActiveSpan("calendar.write_prep_plan", async (span) => {
    const done = <T>(result: T, outcome: string): T => {
      span.setAttribute("northstar.calendar.outcome", outcome);
      return result;
    };
    try {
      const { candidateId, decisionId } = input;
      // 1. The stored plan, re-hashed over the detection it was filed for: what goes to Google is
      // what Paul approved.
      const plan = await ports.readPrepPlan(candidateId, input.requestId);
      if (!plan) return done(err({ kind: "NotFound" as const }), "not_found");
      const contentSha256 = hashOver(plan, plan.filedFor);
      // At most the planner's three blocks (two prep, one warm-up): the ledger's lease is sized for
      // that many inserts, and the record's CHECK allows no more.
      if (
        contentSha256 !== plan.contentSha256 ||
        plan.blocks.length === 0 ||
        plan.blocks.length > MAX_PREP_BLOCKS
      ) {
        return done(err({ kind: "ContentMismatch" as const }), "content_mismatch");
      }
      // 2. The Gate, at the moment it acts (ADR-0002 item 3).
      const verified = await ports.verifyApproval({
        candidateId,
        decisionId,
        kind: "prep_plan",
        subject: prepPlanSubject(plan.proposalId),
        contentSha256,
      });
      if (!verified.ok) {
        span.setAttribute("northstar.calendar.refused", verified.error.kind);
        const refusal =
          verified.error.kind === "UndoWindowOpen"
            ? {
                kind: "NotApproved" as const,
                reason: verified.error.kind,
                retryAt: verified.error.effectiveAt,
              }
            : { kind: "NotApproved" as const, reason: verified.error.kind };
        return done(err(refusal), "not_approved");
      }
      // The ledger and event ids are keyed by the decision, the plan by the request: they must
      // be the same approval.
      if (verified.value.requestId !== input.requestId) {
        span.setAttribute("northstar.calendar.refused", "RequestMismatch");
        return done(
          err({ kind: "NotApproved" as const, reason: "RequestMismatch" as const }),
          "not_approved",
        );
      }
      // 3. The interview as it is now (ADR-0031 item 4): a reschedule makes a new detection
      // version, so the plan's hash over the current one differs and the approval no longer fits.
      const current = plan.current;
      const stale = async () =>
        ports.prepStillCurrent &&
        !(await ports.prepStillCurrent(candidateId, plan.filedFor.detectionId));
      if (
        current === null ||
        current.detectionId !== plan.filedFor.detectionId ||
        !current.confirmed ||
        (await stale())
      ) {
        const now = current ? hashOver(plan, current) : null;
        let withdrawn = false;
        if (now !== null && now !== contentSha256) {
          const closed = await ports.withdrawApproval({
            candidateId,
            requestId: input.requestId,
            by: "gateway",
            newContentSha256: now,
          });
          withdrawn = closed.ok;
          if (!closed.ok)
            span.setAttribute("northstar.calendar.withdraw_refused", closed.error.kind);
        }
        return done(err({ kind: "Rescheduled" as const, withdrawn }), "rescheduled");
      }
      // 4. No write scope: nothing goes to Google, and Paul is told why (ADR-0031 item 8).
      if (!access.hasWriteScope()) {
        return done(
          ok({ kind: "needs_human" as const, reason: "scope_missing" as const }),
          "scope_missing",
        );
      }
      // Built before the claim, so a refusal here can't leave a claim that never resolves.
      const events = plan.blocks.map((b, i) => ({
        id: prepEventId(decisionId, i),
        kind: b.kind,
        start: b.start,
        end: b.end,
      }));
      // 5. Held back now? Then claim nothing: an outage or a pause must not use up the approval's
      // claims (NS-428). The guard still asks again per request after the claim.
      const guard = ports.guard(candidateId);
      const held = await heldNow(guard, () =>
        ports.refusedUntil ? ports.refusedUntil(candidateId, CALENDAR_WRITE_DEPENDENCY) : null,
      );
      if (held !== null) {
        return done(err({ kind: "HeldBack" as const, ...held }), "held_back");
      }
      // One approval, one write (RES-006).
      const claim = await ports.claimPrepWrite(candidateId, decisionId, input.round);
      if (claim.state === "done") {
        return done(
          ok({ kind: "already_written" as const, blockCount: claim.blockCount }),
          "already_written",
        );
      }
      if (claim.state === "in_progress") {
        return done(err({ kind: "InProgress" as const, retryAt: claim.retryAt }), "in_progress");
      }
      span.setAttribute("northstar.calendar.claim", claim.state);
      const client = createCalendarWriteClient({ access, guard });
      // 6. The candidate's calendar: stored, else the marked one an earlier run made before it
      // could store it, else a new one, stored as soon as Google names it.
      const calendarId = await northstarCalendarId(ports, client, candidateId, span);
      // 7. Each block once: its id comes from the decision, so a retry's insert answers 409.
      let created = 0;
      for (const event of events) {
        if (await stale())
          return done(err({ kind: "Rescheduled" as const, withdrawn: false }), "expired");
        const answer = await client
          .insertPrepEvent(calendarId, event, span)
          .catch(async (error: unknown) => {
            if (error instanceof CalendarWriteError && error.status === 404)
              await ports.forgetNorthstarCalendar?.(candidateId, calendarId);
            throw error;
          });
        if (answer === "created") created += 1;
      }
      // 8. The ledger, with the feed event.
      await ports.recordPrepWrite(candidateId, {
        decisionId,
        proposalId: plan.proposalId,
        blockCount: events.length,
      });
      span.setAttributes({
        "northstar.calendar.created": created,
        "northstar.calendar.existing": events.length - created,
      });
      return done(
        ok({ kind: "written" as const, created, existing: events.length - created }),
        "written",
      );
    } catch (error) {
      if (error instanceof CalendarWriteHeldBack) {
        return done(
          err({
            kind: "HeldBack" as const,
            by: error.by,
            what: error.what,
            retryAt: error.retryAt,
          }),
          "held_back",
        );
      }
      // The error's name only: never a message that could hold an id.
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.name : "Error",
      });
      throw error;
    } finally {
      span.end();
    }
  });
}

// The plan's hash over one detection (the one it was filed for, or the current one).
function hashOver(plan: StoredPrepPlan, detection: { detectionId: string; version: number }) {
  return prepPlanContentSha256({
    proposalId: plan.proposalId,
    detectionId: detection.detectionId,
    detectionVersion: detection.version,
    blocks: plan.blocks,
  });
}

async function northstarCalendarId(
  ports: CalendarPorts,
  client: ReturnType<typeof createCalendarWriteClient>,
  candidateId: CandidateId,
  span: Span,
): Promise<string> {
  const stored = await ports.readNorthstarCalendar(candidateId);
  if (stored !== null) {
    span.setAttribute("northstar.calendar.calendar", "stored");
    return stored;
  }
  // Never matched by name alone: only the fixed marker (ADR-0031 item 5).
  const found = await client.findMarkedCalendar(span);
  const calendarId = found ?? (await client.createCalendar(span));
  span.setAttribute("northstar.calendar.calendar", found ? "found" : "created");
  await ports.saveNorthstarCalendar(candidateId, calendarId);
  return calendarId;
}

// Whether the guard would hold a request back now, read before the claim (NS-428): the kill
// switch, then the breaker without asking. A check that throws holds it back too, as the
// requests' own guard does: never an unguarded claim.
async function heldNow(
  guard: CalendarWriteGuard,
  refusedUntil: () => Promise<Date | null> | null,
): Promise<{ by: CalendarWriteHeldBack["by"]; what: string; retryAt: Date | null } | null> {
  try {
    if (!(await guard.isOn(CALENDAR_WRITE_SUBSYSTEM))) {
      return { by: "kill_switch", what: CALENDAR_WRITE_SUBSYSTEM, retryAt: null };
    }
    const until = await refusedUntil();
    return until === null
      ? null
      : { by: "breaker", what: CALENDAR_WRITE_DEPENDENCY, retryAt: until };
  } catch {
    return { by: "guard_error", what: CALENDAR_WRITE_DEPENDENCY, retryAt: null };
  }
}
