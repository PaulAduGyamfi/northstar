// The post-submit mail-receipt confirmation window (NS-604, ADR-0102, Proposed; VECTRA audit §6-4).
// A submission that presses submit but reads no on-page confirmation stops in a "may-have-gone"
// needs_human; the NS-427 reconciliation (read-only, ADR-0040) usually clears it to `submitted`
// from the ATS's receipt email. NS-604 bounds that wait: for T+N minutes from the latest press the
// stop's handoff is held back from the push (readHandoffsToNotify); at the deadline it escalates.
// Receipt-verified only — a network 2xx never advances the status (NS-436, ADR-0059).

// The default grace window: ATS receipts arrive in seconds to minutes (some batching to tens of
// minutes), so two hours covers them without leaving Paul wondering. A worker setting overrides it.
export const DEFAULT_RECEIPT_CONFIRM_MINUTES = 120;

// The ceiling: ENDING_PUSH_WINDOW_HOURS (24h) in minutes, since a handoff is never pushed past that
// window of opening (NS-383) — a longer grace would silence the stop entirely. Held equal to
// ENDING_PUSH_WINDOW_HOURS * 60 by a test in packages/db, where both are importable.
export const MAX_RECEIPT_CONFIRM_MINUTES = 24 * 60;

// Whether a pressed may-have-gone submission's grace window has elapsed by `now` (the Gate's
// clock): its latest press was at least `graceMinutes` ago. Mirrors the SQL in
// readHandoffsToNotify. A stop with no press never went out, so its caller has no press time to
// pass here and pushes as usual; this decides only a pressed stop's escalation.
export function receiptGraceElapsed(latestPressAt: Date, graceMinutes: number, now: Date): boolean {
  return now.getTime() - latestPressAt.getTime() >= graceMinutes * 60_000;
}
