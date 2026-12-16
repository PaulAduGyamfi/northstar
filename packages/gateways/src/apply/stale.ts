import type { HalfFinishedClaim, SubmissionView } from "@northstar/db";
import { ApplicationId, type ApplicationStatus, type CandidateId } from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { ApplyPorts } from "./ports.js";

// Closing a claim whose run died (NS-120, NS-143). One helper for the two paths that find one: a
// repeated submitApplication and the sweep. A dead run may have gone out, so it is never retried:
// the ledger row becomes needs_human (outcome_unknown), which frees the ATS lane, then the
// application follows, with the gateway's key namespace so a repeat writes one event.

export type StalePorts = Pick<ApplyPorts, "recordNeedsHuman" | "transitionApplication">;

// A status move that should always succeed didn't: the ledger and the application disagree, so
// stop loudly instead of reporting an outcome (ADR-0007). Declared here so both paths share it.
export class ApplyInvariantError extends Error {
  constructor(what: string) {
    super(`apply gateway invariant broken: ${what}`);
    this.name = "ApplyInvariantError";
  }
}

// The idempotency key of one status move of one submission. The ledger's own events use
// `apply_submission:<id>:<what>`, so the two never collide.
export const applyMoveKey = (
  applicationId: string,
  submissionId: string,
  to: ApplicationStatus,
): string => `application:${applicationId}:apply:${submissionId}:${to}`;

// Returns false when the ledger refused: another caller closed (or finished) it first, and the
// application is theirs to move.
export async function closeStaleClaim(
  ports: StalePorts,
  candidateId: CandidateId,
  submission: Pick<SubmissionView, "submissionId" | "applicationId">,
): Promise<boolean> {
  const recorded = await ports.recordNeedsHuman(
    candidateId,
    submission.submissionId,
    "outcome_unknown",
  );
  if (!recorded.ok) return false;
  await moveToNeedsHuman(ports, candidateId, submission);
  return true;
}

// Moves the application of a claim the ledger already closed as outcome_unknown to needs_human.
// Used right after the ledger write, and by the sweep for a close whose run crashed between the
// two (NS-177). The keys are the gateway's own (applyMoveKey), so a move already made, by this
// path, a racing sweep or a repeated submitApplication, replays instead of writing again.
// Returns whether any move was written, so a replay alone isn't reported as a repair.
async function moveToNeedsHuman(
  ports: StalePorts,
  candidateId: CandidateId,
  submission: Pick<SubmissionView, "submissionId" | "applicationId">,
): Promise<boolean> {
  const id = submission.submissionId;
  const applicationId = ApplicationId.parse(submission.applicationId);
  const move = (from: ApplicationStatus, to: ApplicationStatus) =>
    ports.transitionApplication({
      candidateId,
      applicationId,
      from,
      to,
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: applyMoveKey(applicationId, id, to),
    });
  const mustMove = async (from: ApplicationStatus, to: ApplicationStatus): Promise<boolean> => {
    const moved = await move(from, to);
    if (!moved.ok) throw new ApplyInvariantError(`move ${from} to ${to}: ${moved.error.kind}`);
    return !moved.value.replayed;
  };
  // The run may have died before its move to submitting; the state machine reaches needs_human
  // only through it.
  const moved = await move("submitting", "needs_human");
  if (moved.ok) return !moved.value.replayed;
  if (moved.error.kind !== "StaleStatus" || moved.error.actual !== "awaiting_approval") {
    throw new ApplyInvariantError(`move submitting to needs_human: ${moved.error.kind}`);
  }
  const first = await mustMove("awaiting_approval", "submitting");
  const second = await mustMove("submitting", "needs_human");
  return first || second;
}

// Finishes the move of a claim whose ledger ended but whose application stayed at submitting
// (NS-376): a run that crashed between recording its ending and moving the application. The move
// is the run's own (applyMoveKey, the same submittedVia), so one the run did make replays. An
// application that moved on meanwhile (Paul's handoff, a later email) is left alone. Returns
// whether a move was written.
async function finishHalfEnded(
  ports: StalePorts,
  candidateId: CandidateId,
  claim: HalfFinishedClaim,
): Promise<boolean> {
  const { submission, submittedVia } = claim;
  // The card and ledger ending are one transaction. Preserve a real CAPTCHA
  // handoff if the worker died before updating the application status.
  const skipForCaptcha =
    !claim.hasHandoff && submission.status === "needs_human" && submission.reason === "captcha";
  const to: ApplicationStatus =
    submission.status === "submitted" ? "submitted" : skipForCaptcha ? "withdrawn" : "needs_human";
  const applicationId = ApplicationId.parse(submission.applicationId);
  const moved = await ports.transitionApplication({
    candidateId,
    applicationId,
    from: "submitting",
    to,
    actor: "agent:apply",
    reason: "",
    inputsSummary: "",
    links: [],
    idempotencyKey: applyMoveKey(applicationId, submission.submissionId, to),
    submittedVia,
    ...(skipForCaptcha ? { reasonCode: "captcha_skipped" as const } : {}),
  });
  if (moved.ok) return !moved.value.replayed;
  if (moved.error.kind === "StaleStatus" && moved.error.actual !== "submitting") return false;
  throw new ApplyInvariantError(`move submitting to ${to}: ${moved.error.kind}`);
}

export type SweepPorts = StalePorts & {
  listStaleClaims: (candidateId: CandidateId) => Promise<SubmissionView[]>;
  listHalfClosedClaims: (candidateId: CandidateId) => Promise<SubmissionView[]>;
  listHalfFinishedClaims: (candidateId: CandidateId) => Promise<HalfFinishedClaim[]>;
};

// Closes every claim of this candidate that died in progress (NS-143), so its ATS lane frees up
// and Paul sees it as needs_human without waiting for the same application to come round again.
// Then finishes the application move of every claim closed without one (NS-177), and of every
// claim whose run recorded its ending but crashed before moving the application (NS-376). Safe to repeat:
// a second sweep finds nothing. Returns the submission ids it closed or repaired. One claim
// that fails doesn't keep the others' lanes stuck (ADR-0007, fail small): the pass goes on and
// throws the first failure still standing at the end, so the caller sees it. A close whose move
// failed but was repaired later in the same pass isn't one: ledger and application agree.
export async function sweepStaleClaims(
  ports: SweepPorts,
  candidateId: CandidateId,
): Promise<string[]> {
  return trace.getTracer("@northstar/gateways").startActiveSpan("apply.sweep", async (span) => {
    try {
      const closed: string[] = [];
      // The newest failure per submission, in the order claims failed.
      const failures = new Map<string, unknown>();
      for (const claim of await ports.listStaleClaims(candidateId)) {
        try {
          if (await closeStaleClaim(ports, candidateId, claim)) closed.push(claim.submissionId);
        } catch (error) {
          failures.set(claim.submissionId, error);
        }
      }
      const staleCount = closed.length;
      let finished = 0;
      // Read after the closes above, so a close that just failed its move is retried here once.
      for (const claim of await ports.listHalfClosedClaims(candidateId)) {
        const id = claim.submissionId;
        try {
          const wrote = await moveToNeedsHuman(ports, candidateId, claim);
          failures.delete(id);
          if (wrote && !closed.includes(id)) closed.push(id);
        } catch (error) {
          failures.set(id, error);
        }
      }
      // Read last: nothing above writes a claim these list, and each is the run's own ending.
      for (const claim of await ports.listHalfFinishedClaims(candidateId)) {
        const id = claim.submission.submissionId;
        try {
          if (await finishHalfEnded(ports, candidateId, claim)) {
            finished += 1;
            if (!closed.includes(id)) closed.push(id);
          }
        } catch (error) {
          failures.set(id, error);
        }
      }
      span.setAttribute("northstar.apply.stale_count", staleCount);
      span.setAttribute("northstar.apply.finished_count", finished);
      span.setAttribute("northstar.apply.repaired_count", closed.length - staleCount - finished);
      span.setAttribute("northstar.apply.failed_count", failures.size);
      const [first] = failures.values();
      if (failures.size > 0) throw first;
      return closed;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "SweepError" });
      throw error;
    } finally {
      span.end();
    }
  });
}
