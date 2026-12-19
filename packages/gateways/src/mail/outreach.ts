import {
  DRAFT_CLAIM_LEASE_MS,
  type readOutreachDraft,
  type VerifyError,
  type verifyApproval,
} from "@northstar/db";
import {
  type CandidateId,
  err,
  type OutreachPackage,
  ok,
  outreachContentSha256,
  outreachFollowUpSubject,
  outreachSubject,
  parseOutreachPackage,
  type Result,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import type { GmailComposeAccess } from "./access.js";
import { createDraftsClient, DRAFTS_DEPENDENCY, DRAFTS_SUBSYSTEM } from "./drafts.js";
import { DraftHeldBack, DraftRequestError, DraftWriteError } from "./errors.js";
import {
  DRAFT_WRITE_BUDGET_MS,
  type DraftClaim,
  type DraftRefusal,
  type DraftWritten,
  heldNow,
  type MailPorts,
} from "./gateway.js";
import { buildNewThreadMessage } from "./message.js";

// The outreach note writer (NS-538, OUT-005, ADR-0085): a note Paul approved becomes one Gmail
// draft in a new thread, once per approval, and is never sent. Paul reads and sends it from Gmail.
// The same checks as writeReplyDraft, in the same order, with two differences:
// - it answers to the `outreach_send` switch too, so pausing outreach holds every note back;
// - a claim whose earlier run's outcome is unknown writes nothing (`OutcomeUnknown`). A new
//   thread has no thread to look in for the marked draft, so a second create could make a second
//   draft beside it; Paul checks his Drafts instead, and his Try again lets the next run write
//   once (no blind retry, NS-453). An attempt the writer knows made nothing is marked, so a 429 or
//   a pause just waits for a later run (claimOutreachDraft in packages/db).
// The run's budget (writeReplyDraft's DRAFT_WRITE_BUDGET_MS) is checked right before the create:
// the checks after the claim are database round trips, and a run that stalled past it must not
// create beside a later run's draft (re-review). A run marks only its own attempt.

export const OUTREACH_SUBSYSTEM = "outreach_send";

export type OutreachMailPorts = Omit<MailPorts, "readReplyDraft"> & {
  // The stored note; null for none, and for a person who opted out (readOutreachDraft).
  readOutreachDraft: (
    candidateId: CandidateId,
    requestId: string,
  ) => ReturnType<typeof readOutreachDraft>;
  verifyApproval: (
    input: Parameters<typeof verifyApproval>[1],
  ) => ReturnType<typeof verifyApproval>;
  // Marks the decision's newest attempt as one that certainly wrote nothing, so the next run may
  // claim it afresh (claimOutreachDraft). Called only when Gmail can't have made the draft.
  markNothingWritten: (
    candidateId: CandidateId,
    decisionId: string,
    attempt: number,
  ) => Promise<void>;
};

export type WriteOutreachInput = {
  candidateId: CandidateId;
  // The Gate's decision id the caller was handed; looked up, never trusted.
  decisionId: string;
  // The `outreach` request whose stored note is written.
  requestId: string;
  // Paul's Try again count on this decision's letters (a fresh claim budget, NS-428).
  round?: number;
};

export type OutreachRefusal =
  | DraftRefusal
  // An earlier run took the claim and its outcome is unknown: nothing more is written.
  | { kind: "OutcomeUnknown" };

export async function writeOutreachDraft(
  ports: OutreachMailPorts,
  access: GmailComposeAccess,
  input: WriteOutreachInput,
): Promise<Result<DraftWritten, OutreachRefusal>> {
  const tracer = trace.getTracer("@northstar/gateways");
  return tracer.startActiveSpan("gmail.write_outreach_draft", async (span) => {
    const done = <T>(result: T, outcome: string): T => {
      span.setAttribute("northstar.mail.outcome", outcome);
      return result;
    };
    try {
      const { candidateId, decisionId } = input;
      // 1–3. The stored note, re-hashed, and the Gate's live approval of it by Paul himself.
      const checked = await checkNote(ports, input);
      if (!checked.ok) return done(err(checked.error), checked.outcome);
      const pkg = checked.value;
      // 4. No compose scope: nothing goes to Gmail (ADR-0025 item 6).
      if (!access.hasComposeScope()) {
        return done(
          ok({ kind: "needs_human" as const, reason: "scope_missing" as const }),
          "scope_missing",
        );
      }
      // Built before the claim, so a refusal here can't leave a claim that never resolves.
      const raw = buildNewThreadMessage({
        to: pkg.to,
        subject: pkg.subject,
        body: pkg.body,
      });
      // 5. Held back now (either switch, or the breaker)? Then claim nothing (NS-428).
      const guard = ports.guard(candidateId);
      const held = await heldNow(
        guard,
        () => (ports.refusedUntil ? ports.refusedUntil(candidateId, DRAFTS_DEPENDENCY) : null),
        [DRAFTS_SUBSYSTEM, OUTREACH_SUBSYSTEM],
      );
      if (held !== null) return done(err({ kind: "HeldBack" as const, ...held }), "held_back");
      // 6. One approval, one draft (RES-006).
      const claim: DraftClaim = await ports.claimDraft(candidateId, decisionId, input.round);
      if (claim.state === "done") {
        return done(
          ok({ kind: "already_created" as const, draftMessageId: claim.draftMessageId }),
          "already_created",
        );
      }
      if (claim.state === "in_progress") {
        return done(err({ kind: "InProgress" as const, retryAt: claim.retryAt }), "in_progress");
      }
      if (claim.state === "unknown") {
        return done(err({ kind: "OutcomeUnknown" as const }), "outcome_unknown");
      }
      const now = ports.now ?? Date.now;
      const claimedAt = now();
      // A claim without its attempt can't be marked: nothing is marked, so it stays in doubt.
      const own = { ...input, attempt: claim.attempt };
      // 7. Once more right before Gmail (security review): an opt-out, a Forget, a withdrawal or a
      // pause that landed while this run was claiming writes nothing. Only the one Gmail call
      // itself is left in the window.
      const again = await checkNote(ports, input);
      if (!again.ok) {
        await nothingWritten(ports, own, span);
        return done(err(again.error), again.outcome);
      }
      const pausedNow = await heldNow(guard, () => null, [DRAFTS_SUBSYSTEM, OUTREACH_SUBSYSTEM]);
      if (pausedNow !== null) {
        await nothingWritten(ports, own, span);
        return done(err({ kind: "HeldBack" as const, ...pausedNow }), "held_back");
      }
      // 8. The one Gmail write, in a new thread, then the ledger. An answer that says Gmail made
      // nothing marks the attempt, so the note waits for a later run, as a reply does; no answer,
      // or a server error, leaves it in doubt (`OutcomeUnknown` next time, never a blind retry).
      // Past the run's budget the claim's lease may have lapsed and another run may be writing.
      if (now() - claimedAt > DRAFT_WRITE_BUDGET_MS) {
        await nothingWritten(ports, own, span);
        return done(
          err({
            kind: "InProgress" as const,
            retryAt: new Date(claimedAt + DRAFT_CLAIM_LEASE_MS),
          }),
          "over_budget",
        );
      }
      const client = createDraftsClient({ access, guard });
      let draftMessageId: string;
      try {
        draftMessageId = await client.createDraft(raw, null, span);
      } catch (error) {
        if (madeNothing(error)) await nothingWritten(ports, own, span);
        throw error;
      }
      await ports.recordDraft(candidateId, decisionId, draftMessageId);
      return done(ok({ kind: "created" as const, draftMessageId }), "created");
    } catch (error) {
      if (error instanceof DraftHeldBack) {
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
      // The error's name only: never a message that could hold an address or text.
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

// Whether a failed create certainly made no draft: held back or refused before the request, or a
// 4xx answer (429 included). No answer (status 0) and a 5xx may have made one.
function madeNothing(error: unknown): boolean {
  if (error instanceof DraftHeldBack || error instanceof DraftRequestError) return true;
  if (error instanceof DraftWriteError) return error.status >= 400 && error.status < 500;
  return false;
}

// Best effort: a mark that fails leaves the attempt in doubt, the safe side.
async function nothingWritten(
  ports: OutreachMailPorts,
  run: WriteOutreachInput & { attempt: number | undefined },
  span: Span,
): Promise<void> {
  if (run.attempt === undefined) return;
  try {
    await ports.markNothingWritten(run.candidateId, run.decisionId, run.attempt);
  } catch {
    span.setAttribute("northstar.mail.mark_failed", true);
  }
}

type Checked =
  | { ok: true; value: OutreachPackage }
  | { ok: false; error: DraftRefusal; outcome: string };

// The stored note, parsed and re-hashed (what goes to Gmail is what Paul approved), then the Gate
// for this exact note, this request and Paul's own decision (ADR-0002 item 3).
async function checkNote(ports: OutreachMailPorts, input: WriteOutreachInput): Promise<Checked> {
  const { candidateId, decisionId } = input;
  const stored = await ports.readOutreachDraft(candidateId, input.requestId);
  if (!stored) return { ok: false, error: { kind: "NotFound" }, outcome: "not_found" };
  const parsed = parseOutreachPackage({
    targetId: stored.targetId,
    to: stored.to,
    subject: stored.subject,
    body: stored.body,
    cites: stored.cites,
  });
  const mismatch = {
    ok: false,
    error: { kind: "ContentMismatch" },
    outcome: "content_mismatch",
  } as const;
  if (!parsed.ok) return mismatch;
  const contentSha256 = outreachContentSha256(parsed.value);
  if (contentSha256 !== stored.contentSha256) return mismatch;
  const verified = await ports.verifyApproval({
    candidateId,
    decisionId,
    kind: "outreach",
    // The follow-up (NS-538 slice 4c-3) was filed under its own subject: a follow-up the store
    // reads wrongly meets the other subject and is refused, never written under the first's OK.
    subject: stored.followUp
      ? outreachFollowUpSubject(parsed.value.targetId)
      : outreachSubject(parsed.value.targetId),
    contentSha256,
  });
  if (!verified.ok)
    return { ok: false, error: notApproved(verified.error), outcome: "not_approved" };
  // The ledger is keyed by the decision, the note by the request: they must be one approval.
  if (verified.value.requestId !== input.requestId) return refused("RequestMismatch");
  // No rule ever approves outreach (migration 0138's guard); refuse one anyway.
  if (verified.value.decidedBy !== "user") return refused("NotByPaul");
  return { ok: true, value: parsed.value };
}

function refused(reason: "RequestMismatch" | "NotByPaul"): Checked {
  trace.getActiveSpan()?.setAttribute("northstar.mail.refused", reason);
  return { ok: false, error: { kind: "NotApproved", reason }, outcome: "not_approved" };
}

// The Gate's refusal, with the window's end when it is the undo window (a retry, never a drop).
function notApproved(e: VerifyError): DraftRefusal {
  trace.getActiveSpan()?.setAttribute("northstar.mail.refused", e.kind);
  return e.kind === "UndoWindowOpen"
    ? { kind: "NotApproved", reason: e.kind, retryAt: e.effectiveAt }
    : { kind: "NotApproved", reason: e.kind };
}
