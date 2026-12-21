// Waiting for a verification email during an account step, or (NS-601) for the security code
// Greenhouse's form emails after the approved press (NS-322, ADR-0039 item 4, ADR-0040
// item 6's third use, VER-001…006). The Apply Gateway's account steps call this port; the worker
// binds it (`apps/worker/src/verification-port.ts`) to the stored catcher and a Gmail reader made
// from Paul's stored read-only grant. This package doesn't depend on packages/inbox, so the shapes
// here are the gateway's own.
//
// The order matters: `open` before the step that makes the site send the email (the catcher only
// takes mail received after its window opened), then `wait` after it. Nothing here writes to Gmail.

// The account steps that send a verification email. Never `submit`: a plain application form
// has no account step.
export const ACCOUNT_PURPOSES = ["sign_up", "sign_in", "password_reset"] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];
// The one use outside an account step (Paul's decision, 2026-12-20): the security code
// Greenhouse's form emails after the approved press (`formEmailCode`, `submit.ts`). Only that
// caller may open a `submit` window.
export type FormPurpose = "submit";

export type VerificationRequest = {
  // Plain labels for the feed ("Acme", "Workday"), as the catcher's window takes them.
  tenant: string;
  ats: string;
  purpose: AccountPurpose | FormPurpose;
  // Domains the email may come from, and hosts a magic link may point to (empty: never open one).
  senderDomains: readonly string[];
  linkHosts: readonly string[];
  // How long the window stays open, when shorter than the catcher's default: a step with its own
  // time limit asks for less, so the wait ends with it. The catcher may still restart a window
  // that saw no mail once, so a caller that won't press "resend" also calls `close`.
  ttlMs?: number;
};

// A code or link, held only in memory. It prints as "[redacted]" (the catcher's own
// VerificationSecret satisfies this); only the step that types or opens it calls `reveal`.
export type HeldSecret = { reveal(): string };

// Why no read could happen: the stored grant's own answers (`ReadAccess`, src/google/reads.ts).
// Every one is a handoff for this step; none opens a window or reads any mail.
export type ReadsUnavailable =
  | "paused"
  | "not_connected"
  | "broken"
  | "unreadable"
  | "unavailable"
  // Google refused the reads client itself (the wording sweep, 2026-12-10): no window opens.
  | "client_refused"
  | "held_back";

export type OpenResult = { ok: true; windowId: string } | { ok: false; reason: ReadsUnavailable };

export type WaitResult =
  | { status: "verified"; windowId: string; kind: "code" | "link"; secret: HeldSecret }
  // The email came but can't be used safely, or none came after the one resend: Paul's hands.
  | {
      status: "needs_human";
      windowId: string;
      reason: "link_host_not_allowed" | "ambiguous_content" | "message_too_large" | "no_email";
    }
  // No email in the window: press the site's "resend" once, then `wait` again (VER-006).
  | { status: "resend"; windowId: string }
  // The window was closed meanwhile (another run took it): nothing to read.
  | { status: "closed"; windowId: string }
  | { status: "unavailable"; windowId: string; reason: ReadsUnavailable };

export interface VerificationPort {
  open(candidateId: string, request: VerificationRequest): Promise<OpenResult>;
  wait(candidateId: string, windowId: string): Promise<WaitResult>;
  // Ends a window nobody will wait on again (NS-601), so it can't overlap the next one and make
  // the next email ambiguous. Best effort: a window already closed is left as it is.
  close?(candidateId: string, windowId: string): Promise<void>;
}
