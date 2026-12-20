// The per-site breaker for the built-in "Your profile only" rule (NS-572, ADR-0093 item 5): after
// this many unverified sends in a row on one job site, Northstar switches that site off for the rule.
// Plain code, no I/O.
// 1 for the Ashby canary (NS-587, Paul 2026-12-20): while receipts are unproven, a send that may have
// gone wrong costs a real application, which can't be undone, so one is enough to stop and look.
// Steady state may set it back to 2 (Paul's decision 5, 2026-12-19, NS-572); nothing else changes.
export const PROFILE_SITE_TRIP_AFTER = 1;

// The pause line the breaker writes on the switch, from the threshold (or a given one).
export function siteTripReason(n: number = PROFILE_SITE_TRIP_AFTER): string {
  return n === 1 ? "Paused after 1 unverified send" : `Paused after ${n} unverified sends in a row`;
}

// One finished attempt, as the breaker reads it: the submission's status and reason, whether it has
// a press row (it pressed submit, or may have), and its handoff's outcome, if any.
export type SiteAttempt = {
  status: "in_progress" | "submitted" | "needs_human";
  reason: string | null;
  pressed: boolean;
  handoffOutcome: string | null;
};

export type SendVerdict = "verified" | "unverified" | "not_a_send";

// What an attempt says about the site's sends.
// - Verified: the gateway saw the confirmation (`submitted`), or the stop was later proved by a
//   receipt email (`mail_confirmed`, ADR-0088) or by Paul marking it sent by hand.
// - Unverified: it pressed submit, or may have, and ended without proof. `outcome_unknown` counts
//   with or without a press row: doubt counts, as for pacing (`countsForPacing`). A network success
//   is never an input (NS-436).
// - Not a send: still running, or stopped before any press (a changed form, a question it couldn't
//   fill, a check at open). These neither count nor reset the run.
export function sendVerdict(attempt: SiteAttempt): SendVerdict {
  if (attempt.status === "submitted") return "verified";
  if (attempt.status !== "needs_human") return "not_a_send";
  if (attempt.handoffOutcome === "mail_confirmed" || attempt.handoffOutcome === "submitted") {
    return "verified";
  }
  if (attempt.reason === "outcome_unknown" || attempt.pressed) return "unverified";
  return "not_a_send";
}

// Whether the site should be switched off: its newest sends, newest first, after skipping what
// isn't a send, are `PROFILE_SITE_TRIP_AFTER` unverified ones in a row.
export function shouldTripSite(newestFirst: readonly SiteAttempt[]): boolean {
  const sends = newestFirst
    .map(sendVerdict)
    .filter((v) => v !== "not_a_send")
    .slice(0, PROFILE_SITE_TRIP_AFTER);
  return sends.length === PROFILE_SITE_TRIP_AFTER && sends.every((v) => v === "unverified");
}
