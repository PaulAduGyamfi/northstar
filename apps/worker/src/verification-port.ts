import type { CandidateId } from "@northstar/domain";
import type {
  GoogleReadToken,
  OpenResult,
  ReadAccess,
  VerificationPort,
  VerificationRequest,
  WaitResult,
} from "@northstar/gateways";
import {
  type CandidatePick,
  type PollGmail,
  pollWindow,
  type StoredCatcher,
  type VerificationWindow,
} from "@northstar/inbox";
import { SpanStatusCode, trace } from "@opentelemetry/api";

// The account steps' wait for a verification email (NS-322, ADR-0039 item 4), bound to the
// stored catcher and a Gmail reader made from Paul's stored read-only grant: ADR-0040 item 6's
// third use. Read-only, for that window only, behind the `google_reads` switch and the `google`
// breaker (`googleReadAccess`), each Gmail read behind `google_reads` and the `gmail` breaker (the
// caller's `gmail` port, `pausableReads`). Plain code over ports; no caller yet: the Workday
// account steps bind it.
//
// The access token is held in this process only, per window, and dropped when the window ends or
// asks for a resend (the next `wait` swaps the grant again). It never enters Temporal's history,
// a span, a log or an error, and neither does a code or link: those stay in the catcher's
// `VerificationSecret`, which prints "[redacted]".

export type VerificationPortDeps = {
  // `googleReadAccess` for the candidate (the switch, the breaker and the grant).
  access: (candidateId: CandidateId) => Promise<ReadAccess>;
  // The stored catcher over `dbWindowStore` for the candidate.
  catcher: (candidateId: CandidateId) => StoredCatcher;
  // The window as stored now (a resend restarts it), or null when it is closed or unknown.
  readWindow: (candidateId: CandidateId, windowId: string) => Promise<VerificationWindow | null>;
  // A Gmail reader for this token, behind `google_reads` and the `gmail` breaker.
  gmail: (candidateId: CandidateId, token: GoogleReadToken) => PollGmail;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  // The model's pick for an ambiguous mail (NS-149); without it, ambiguity is a handoff.
  pick?: CandidatePick;
  intervalMs?: number;
};

const tracer = trace.getTracer("@northstar/worker");

export function createVerificationPort(deps: VerificationPortDeps): VerificationPort {
  // windowId → the token swapped when it opened. Memory only.
  const tokens = new Map<string, GoogleReadToken>();

  async function tokenFor(
    candidateId: CandidateId,
  ): Promise<
    | { ok: true; token: GoogleReadToken }
    | { ok: false; access: Exclude<ReadAccess, { kind: "ok" }> }
  > {
    const access = await deps.access(candidateId);
    return access.kind === "ok" ? { ok: true, token: access.token } : { ok: false, access };
  }

  async function open(candidateId: string, request: VerificationRequest): Promise<OpenResult> {
    const id = candidateId as CandidateId;
    // Reads must be possible before a window is opened: otherwise the step would make the site
    // send an email nobody can read.
    const got = await tokenFor(id);
    if (!got.ok) return { ok: false, reason: unavailableReason(got.access) };
    const window = await deps.catcher(id).open({
      tenant: request.tenant,
      ats: request.ats,
      purpose: request.purpose,
      senderDomains: request.senderDomains,
      linkHosts: request.linkHosts,
    });
    tokens.set(window.id, got.token);
    return { ok: true, windowId: window.id };
  }

  async function wait(candidateId: string, windowId: string): Promise<WaitResult> {
    return tracer.startActiveSpan("verification.wait", async (span) => {
      // The window's id and the outcome only: never a domain, code, link or token.
      span.setAttribute("verification.window_id", windowId);
      try {
        const result = await waitOnce(candidateId as CandidateId, windowId);
        span.setAttribute("verification.wait.outcome", result.status);
        if (result.status === "needs_human" || result.status === "unavailable") {
          span.setAttribute("verification.wait.reason", result.reason);
        }
        return result;
      } catch (error) {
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

  async function waitOnce(candidateId: CandidateId, windowId: string): Promise<WaitResult> {
    const catcher = deps.catcher(candidateId);
    for (;;) {
      const window = await deps.readWindow(candidateId, windowId);
      if (window === null) {
        tokens.delete(windowId);
        return { status: "closed", windowId };
      }
      let token = tokens.get(windowId);
      if (token === undefined) {
        // A wait after a resend, or in another process than the open: swap the grant again.
        const got = await tokenFor(candidateId);
        if (!got.ok)
          return { status: "unavailable", windowId, reason: unavailableReason(got.access) };
        token = got.token;
        tokens.set(windowId, token);
      }
      const polled = await pollWindow(
        {
          gmail: deps.gmail(candidateId, token),
          catcher,
          now: deps.now,
          sleep: deps.sleep,
          ...(deps.pick ? { pick: deps.pick } : {}),
        },
        window,
        deps.intervalMs === undefined ? {} : { intervalMs: deps.intervalMs },
      );
      if (polled.status === "verified") {
        tokens.delete(windowId);
        return { status: "verified", windowId, kind: polled.kind, secret: polled.secret };
      }
      if (polled.status === "needs_human") {
        tokens.delete(windowId);
        return { status: "needs_human", windowId, reason: polled.reason };
      }
      // The window ended with no usable mail: the catcher decides (VER-006).
      const next = await catcher.timeout(windowId);
      if (next.action === "wait") continue; // read before its end (clock skew): poll on
      tokens.delete(windowId);
      if (next.action === "resend") return { status: "resend", windowId };
      if (next.action === "needs_human")
        return { status: "needs_human", windowId, reason: "no_email" };
      return { status: "closed", windowId };
    }
  }

  return { open, wait };
}

function unavailableReason(access: Exclude<ReadAccess, { kind: "ok" }>) {
  return access.kind;
}
