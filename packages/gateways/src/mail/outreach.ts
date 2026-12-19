import type { readOutreachDraft, VerifyError, verifyApproval } from "@northstar/db";
import {
  type CandidateId,
  err,
  ok,
  outreachContentSha256,
  outreachSubject,
  parseOutreachPackage,
  type Result,
} from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { GmailComposeAccess } from "./access.js";
import { createDraftsClient, DRAFTS_DEPENDENCY, DRAFTS_SUBSYSTEM } from "./drafts.js";
import { DraftHeldBack } from "./errors.js";
import {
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
//   draft beside it; Paul checks his Drafts instead (no blind retry, NS-453).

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
      // 1–2. The stored note, checked and re-hashed: what goes to Gmail is what Paul approved.
      const stored = await ports.readOutreachDraft(candidateId, input.requestId);
      if (!stored) return done(err({ kind: "NotFound" as const }), "not_found");
      const parsed = parseOutreachPackage({
        targetId: stored.targetId,
        to: stored.to,
        subject: stored.subject,
        body: stored.body,
        cites: stored.cites,
      });
      if (!parsed.ok) return done(err({ kind: "ContentMismatch" as const }), "content_mismatch");
      const pkg = parsed.value;
      const contentSha256 = outreachContentSha256(pkg);
      if (contentSha256 !== stored.contentSha256) {
        return done(err({ kind: "ContentMismatch" as const }), "content_mismatch");
      }
      // 3. The Gate, at the moment it acts (ADR-0002 item 3).
      const verified = await ports.verifyApproval({
        candidateId,
        decisionId,
        kind: "outreach",
        subject: outreachSubject(pkg.targetId),
        contentSha256,
      });
      if (!verified.ok) return done(err(notApproved(verified.error)), "not_approved");
      if (verified.value.requestId !== input.requestId) {
        span.setAttribute("northstar.mail.refused", "RequestMismatch");
        return done(
          err({ kind: "NotApproved" as const, reason: "RequestMismatch" as const }),
          "not_approved",
        );
      }
      // No rule ever approves outreach (migration 0138's guard); refuse one anyway.
      if (verified.value.decidedBy !== "user") {
        span.setAttribute("northstar.mail.refused", "NotByPaul");
        return done(
          err({ kind: "NotApproved" as const, reason: "NotByPaul" as const }),
          "not_approved",
        );
      }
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
        decisionId,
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
      const client = createDraftsClient({ access, guard });
      // 7. The one Gmail write, in a new thread, then the ledger.
      const draftMessageId = await client.createDraft(raw, null, span);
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

// The Gate's refusal, with the window's end when it is the undo window (a retry, never a drop).
function notApproved(e: VerifyError): DraftRefusal {
  trace.getActiveSpan()?.setAttribute("northstar.mail.refused", e.kind);
  return e.kind === "UndoWindowOpen"
    ? { kind: "NotApproved", reason: e.kind, retryAt: e.effectiveAt }
    : { kind: "NotApproved", reason: e.kind };
}
