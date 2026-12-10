// Which To approve cards are urgent (NS-421), by plain code over stored times only (Paul,
// 2026-12-10: "Sure" to urgency ordering). The page orders each group by it and shows the reason
// as a chip; it never changes what may be approved.
// - a prep plan whose interview starts in the next 48 hours;
// - a reply to an email the company sent in the last 24 hours;
// - an application package whose job was posted (else first seen) in the last 24 hours.

export const URGENCY_REASONS = ["interview_soon", "company_wrote", "fresh_posting"] as const;
export type UrgencyReason = (typeof URGENCY_REASONS)[number];

export type UrgencyFacts =
  | { kind: "interview"; at: Date }
  | { kind: "company_wrote"; at: Date }
  | { kind: "posting"; at: Date; fit: number | null };

export type Urgency = { reason: UrgencyReason; at: string; fit: number | null };

const HOUR_MS = 60 * 60 * 1000;
export const INTERVIEW_SOON_HOURS = 48;
export const RECENT_HOURS = 24;

export function urgencyOf(
  kind: string,
  facts: UrgencyFacts | undefined,
  now: number,
): Urgency | null {
  if (facts === undefined) return null;
  const t = facts.at.getTime();
  if (Number.isNaN(t)) return null;
  const at = facts.at.toISOString();
  if (kind === "prep_plan" && facts.kind === "interview") {
    // An interview already under way or past is no longer something to prepare for.
    return t > now && t - now <= INTERVIEW_SOON_HOURS * HOUR_MS
      ? { reason: "interview_soon", at, fit: null }
      : null;
  }
  // A time a little ahead of this clock (another machine's) still counts as just now.
  const age = now - t;
  const recent = age <= RECENT_HOURS * HOUR_MS && age >= -HOUR_MS;
  if (kind === "email_reply" && facts.kind === "company_wrote") {
    return recent ? { reason: "company_wrote", at, fit: null } : null;
  }
  if (kind === "application_package" && facts.kind === "posting") {
    return recent ? { reason: "fresh_posting", at, fit: facts.fit } : null;
  }
  return null;
}
