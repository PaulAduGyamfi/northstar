import { CandidateId } from "@northstar/domain";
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
  createGmailClient,
  GmailAccess,
  pollWindow,
  type StoredCatcher,
  type VerificationWindow,
} from "@northstar/inbox";
import type { CallGuard } from "@northstar/llm";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { pausableReads } from "./wiring.js";

// The wait for a verification email: the account steps' (NS-322, ADR-0039 item 4) and, since
// NS-601, the Greenhouse form's emailed security code after the approved press. Bound to the
// stored catcher and a Gmail reader made from Paul's stored read-only grant: ADR-0040 item 6's
// proposed third use. Read-only, for that window only, behind the `google_reads` switch and the
// `google` breaker (`googleReadAccess`). The Gmail reader is built here, never handed in, so every
// read goes through `pausableReads` (the `google_reads` switch) and the `gmail` breaker. Plain code
// over ports; bound into the account steps by `accountStepsPorts` (`wiring.ts`, slice 3d-2b).
//
// The access token is held in this process only, per window, and dropped when the window ends,
// asks for a resend, a wait fails, or the window's own end passes with no wait (an account step
// that failed after `open`). It never enters Temporal's history, a span, a log or an error, and
// neither does a code or link: those stay in the catcher's `VerificationSecret`, which prints
// "[redacted]". Never return a `WaitResult` from an activity: reveal the secret inside it.

export type VerificationPortDeps = {
  // `googleReadAccess` for the candidate (the switch, the breaker and the grant).
  access: (candidateId: CandidateId) => Promise<ReadAccess>;
  // The stored catcher over `dbWindowStore` for the candidate.
  catcher: (candidateId: CandidateId) => StoredCatcher;
  // The window as stored now (a resend restarts it), or null when it is closed or unknown.
  readWindow: (candidateId: CandidateId, windowId: string) => Promise<VerificationWindow | null>;
  // The stored switches and breakers for the candidate; the port wraps it in `pausableReads`.
  guard: (candidateId: CandidateId) => CallGuard;
  // Gmail's HTTP transport (the global `fetch` in the worker; a fake in tests).
  fetch: typeof fetch;
  random: () => number;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  // Ends a window nobody waits on any more (NS-601): closed in the store as "no email", unless
  // it is already closed. Unbound, `close` only drops the held token.
  closeWindow?: (candidateId: CandidateId, windowId: string) => Promise<void>;
  // The model's pick for an ambiguous mail (NS-149), per candidate (NS-194: each candidate's own
  // gateway, switch, breaker and spend). Without it, ambiguity is a handoff.
  pick?: (candidateId: CandidateId) => CandidatePick;
  intervalMs?: number;
};

// At most this many windows hold a token at once: an account step runs one window at a time, so
// more means windows were opened and abandoned. The oldest is dropped (its wait swaps again).
export const MAX_HELD_TOKENS = 8;
// A wait that keeps being told "wait" by the catcher (clock skew) polls again at most this often.
const MAX_ROUNDS = 3;

type Held = { token: GoogleReadToken; expiresAt: Date };

const tracer = trace.getTracer("@northstar/worker");

// The port plus how many windows hold a token now (tests show abandoned windows are dropped).
export type BoundVerificationPort = VerificationPort & { heldTokens(): number };

export function createVerificationPort(deps: VerificationPortDeps): BoundVerificationPort {
  // `<candidate>:<window>` → the token swapped for it and the window's end. Memory only.
  const tokens = new Map<string, Held>();
  const keyOf = (candidateId: CandidateId, windowId: string) => `${candidateId}:${windowId}`;

  // Drop every token whose window has ended: a step that failed after `open` never waits.
  function prune(): void {
    const now = deps.now().getTime();
    for (const [key, held] of tokens) {
      if (held.expiresAt.getTime() <= now) tokens.delete(key);
    }
  }

  function hold(key: string, held: Held): void {
    tokens.delete(key);
    while (tokens.size >= MAX_HELD_TOKENS) {
      const oldest = tokens.keys().next().value;
      if (oldest === undefined) break;
      tokens.delete(oldest);
    }
    tokens.set(key, held);
  }

  async function tokenFor(
    candidateId: CandidateId,
  ): Promise<
    | { ok: true; token: GoogleReadToken }
    | { ok: false; access: Exclude<ReadAccess, { kind: "ok" }> }
  > {
    const access = await deps.access(candidateId);
    return access.kind === "ok" ? { ok: true, token: access.token } : { ok: false, access };
  }

  async function open(candidate: string, request: VerificationRequest): Promise<OpenResult> {
    const candidateId = CandidateId.parse(candidate);
    prune();
    // Reads must be possible before a window is opened: otherwise the step would make the site
    // send an email nobody can read.
    const got = await tokenFor(candidateId);
    if (!got.ok) return { ok: false, reason: got.access.kind };
    const window = await deps.catcher(candidateId).open({
      tenant: request.tenant,
      ats: request.ats,
      purpose: request.purpose,
      senderDomains: request.senderDomains,
      linkHosts: request.linkHosts,
      ...(request.ttlMs === undefined ? {} : { ttlMs: request.ttlMs }),
    });
    hold(keyOf(candidateId, window.id), { token: got.token, expiresAt: window.expiresAt });
    return { ok: true, windowId: window.id };
  }

  async function wait(candidate: string, windowId: string): Promise<WaitResult> {
    const candidateId = CandidateId.parse(candidate);
    return tracer.startActiveSpan("verification.wait", async (span) => {
      // The window's id and the outcome only: never a domain, code, link or token.
      span.setAttribute("verification.window_id", windowId);
      try {
        prune();
        const result = await waitOnce(candidateId, windowId);
        span.setAttribute("verification.wait.outcome", result.status);
        if (result.status === "needs_human" || result.status === "unavailable") {
          span.setAttribute("verification.wait.reason", result.reason);
        }
        return result;
      } catch (error) {
        // A failed wait keeps no token: the next wait swaps again.
        tokens.delete(keyOf(candidateId, windowId));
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
    const key = keyOf(candidateId, windowId);
    const catcher = deps.catcher(candidateId);
    for (let round = 0; ; round++) {
      const window = await deps.readWindow(candidateId, windowId);
      if (window === null) {
        tokens.delete(key);
        return { status: "closed", windowId };
      }
      let token = tokens.get(key)?.token;
      if (token === undefined) {
        // A wait after a resend, or in another process than the open: swap the grant again.
        const got = await tokenFor(candidateId);
        if (!got.ok) return { status: "unavailable", windowId, reason: got.access.kind };
        token = got.token;
        hold(key, { token, expiresAt: window.expiresAt });
      }
      const gmail = createGmailClient({
        access: new GmailAccess(token.value()),
        fetch: deps.fetch,
        sleep: deps.sleep,
        random: deps.random,
        // Every read asks `google_reads` first, then the `gmail` breaker.
        guard: pausableReads(deps.guard(candidateId)),
      });
      const pick = deps.pick?.(candidateId);
      // How each offered email was judged, by the catcher's own fixed status words: counts only.
      const judged: Record<string, number> = {};
      const count = <T extends { status: string }>(result: T): T => {
        judged[result.status] = (judged[result.status] ?? 0) + 1;
        return result;
      };
      const counting = {
        offer: async (m: Parameters<StoredCatcher["offer"]>[0]) => count(await catcher.offer(m)),
        offerAssisted: async (
          m: Parameters<StoredCatcher["offerAssisted"]>[0],
          p: Parameters<StoredCatcher["offerAssisted"]>[1],
        ) => count(await catcher.offerAssisted(m, p)),
      };
      const polled = await pollWindow(
        {
          gmail,
          catcher: counting,
          now: deps.now,
          sleep: deps.sleep,
          ...(pick ? { pick } : {}),
        },
        window,
        deps.intervalMs === undefined ? {} : { intervalMs: deps.intervalMs },
      );
      if (polled.status === "timed_out") {
        // A wait that found nothing says what it saw (the worker's terminal shows it): counts,
        // status words and an error's class. Never a sender, subject, id, code or link.
        console.log(
          JSON.stringify({
            msg: "Verification mail watch",
            offered: polled.offered,
            readsOk: polled.readsOk,
            lastError: polled.lastError,
            judged,
          }),
        );
      }
      if (polled.status === "verified") {
        tokens.delete(key);
        return { status: "verified", windowId, kind: polled.kind, secret: polled.secret };
      }
      if (polled.status === "needs_human") {
        tokens.delete(key);
        return { status: "needs_human", windowId, reason: polled.reason };
      }
      if (polled.lastError === "HeldBack") {
        // Reads were paused or the breaker opened during the wait: pressing the site's resend
        // would send an email nobody can read. Say why instead, and keep the window as it is.
        tokens.delete(key);
        const got = await tokenFor(candidateId);
        return {
          status: "unavailable",
          windowId,
          reason: got.ok ? "held_back" : got.access.kind,
        };
      }
      if (polled.lastError !== null && polled.readsOk === 0 && polled.offered === 0) {
        // Every Gmail list read failed (a refused or expired token, Gmail down) and no mail was seen
        // (NS-428): "no email came" isn't known, so never press the site's resend or tell Paul
        // none came. Say Gmail couldn't be read instead, and keep the window as it is.
        tokens.delete(key);
        return { status: "unavailable", windowId, reason: "unavailable" };
      }
      // The window ended with no usable mail: the catcher decides (VER-006).
      const next = await catcher.timeout(windowId);
      // Read before its end (clock skew): poll on, a few times at most.
      if (next.action === "wait" && round + 1 < MAX_ROUNDS) continue;
      tokens.delete(key);
      if (next.action === "wait") return { status: "unavailable", windowId, reason: "unavailable" };
      if (next.action === "resend") return { status: "resend", windowId };
      if (next.action === "needs_human")
        return { status: "needs_human", windowId, reason: "no_email" };
      return { status: "closed", windowId };
    }
  }

  // A caller that gave up on its window (the Greenhouse code wait, NS-601): drop its token and
  // end it in the store, so a restarted window can't overlap the next one.
  async function close(candidate: string, windowId: string): Promise<void> {
    const candidateId = CandidateId.parse(candidate);
    tokens.delete(keyOf(candidateId, windowId));
    await deps.closeWindow?.(candidateId, windowId);
  }

  return {
    open,
    wait,
    close,
    heldTokens: () => {
      prune();
      return tokens.size;
    },
  };
}
