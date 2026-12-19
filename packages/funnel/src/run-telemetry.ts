import type { TelemetryAttempt, TelemetryRows, TelemetrySubmitted } from "@northstar/db";
import { type Rate, rate, SUBMISSION_ATS } from "@northstar/domain";

// Run telemetry (NS-546, ADR-0087, accepted as written): how well Northstar's own submissions go,
// derived on read from the submission ledger and never stored. Pure code over the reader's rows.
// Every rate is the domain's `rate(k, n)`: below MIN_SAMPLE (20) it has no number, only "not
// enough". What comes out is numbers and fixed codes only: never a label, value, URL or name.

// The window: 90 days unless the caller asks for 7 to 365 (ADR-0087 item 2).
export const TELEMETRY_DEFAULT_DAYS = 90;
export const TELEMETRY_MIN_DAYS = 7;
export const TELEMETRY_MAX_DAYS = 365;

// The start of the window `days` long ending at `now`, the days held to their bounds.
export function telemetryWindow(
  now: Date,
  days: number = TELEMETRY_DEFAULT_DAYS,
): { days: number; since: Date } {
  const whole = Number.isInteger(days) ? days : TELEMETRY_DEFAULT_DAYS;
  const held = Math.min(TELEMETRY_MAX_DAYS, Math.max(TELEMETRY_MIN_DAYS, whole));
  return { days: held, since: new Date(now.getTime() - held * 86_400_000) };
}

// Where an unproven press stands now (ADR-0087 item 4): no outcome yet, Paul's own "I submitted it"
// (his word, not proof), his "it didn't go through", given up, or any other closing.
export const SILENT_STATES = ["open", "paul_said_sent", "not_sent", "gave_up", "other"] as const;
export type SilentState = (typeof SILENT_STATES)[number];

// The ATS codes a result may name: the ledger's own, `none` (never claimed by Northstar) and
// `other` for anything outside the list, so a stray value can never reach a reader as text.
export type TelemetryAts = (typeof SUBMISSION_ATS)[number] | "none" | "other";

export type AttemptMetrics = {
  // Proven sent: a DOM confirmation or a tagged mail receipt, over all attempts (item 3).
  verifiedSubmit: Rate & { dom: number; mail: number };
  // Pressed with neither proof, over pressed attempts, by where each stands now (item 4).
  silentFailure: Rate & { states: Record<SilentState, number> };
  // Not stopped because the form couldn't be mapped, over all attempts: a named proxy for
  // field-fill accuracy, which today's data can't measure (item 6).
  formCoverage: Rate;
};

export type AutonomousMetrics = {
  // Sent with no click from Paul (`auto`), over all submitted applications (item 5).
  autonomous: Rate;
  // Sent by Northstar at all (`auto` or `approved`), over the same applications.
  sentByNorthstar: Rate;
};

export type RunTelemetry = {
  days: number;
  // The reader kept only its newest rows: the rates cover those.
  capped: boolean;
  attempts: AttemptMetrics & { byAts: { ats: TelemetryAts; metrics: AttemptMetrics }[] };
  submitted: AutonomousMetrics & { byAts: { ats: TelemetryAts; metrics: AutonomousMetrics }[] };
};

const KNOWN_ATS = new Set<string>(SUBMISSION_ATS);
// A stop that means the form couldn't be mapped to Paul's approved values.
const UNMAPPED = new Set(["unmapped_required", "form_changed"]);

const atsCode = (ats: string | null): TelemetryAts =>
  ats === null ? "none" : KNOWN_ATS.has(ats) ? (ats as TelemetryAts) : "other";

const domProven = (a: TelemetryAttempt) => a.status === "submitted";
const mailProven = (a: TelemetryAttempt) => a.handoffOutcome === "mail_confirmed";

function silentState(outcome: string | null): SilentState {
  if (outcome === null) return "open";
  if (outcome === "submitted") return "paul_said_sent";
  if (outcome === "retry_not_sent") return "not_sent";
  if (outcome === "gave_up") return "gave_up";
  return "other";
}

function attemptMetrics(attempts: readonly TelemetryAttempt[]): AttemptMetrics {
  const dom = attempts.filter(domProven).length;
  const mail = attempts.filter((a) => !domProven(a) && mailProven(a)).length;
  const pressed = attempts.filter((a) => a.pressed);
  const unproven = pressed.filter((a) => !domProven(a) && !mailProven(a));
  const states = Object.fromEntries(SILENT_STATES.map((s) => [s, 0])) as Record<
    SilentState,
    number
  >;
  for (const a of unproven) states[silentState(a.handoffOutcome)] += 1;
  const mapped = attempts.filter((a) => a.reason === null || !UNMAPPED.has(a.reason)).length;
  return {
    verifiedSubmit: { ...rate(dom + mail, attempts.length), dom, mail },
    silentFailure: { ...rate(unproven.length, pressed.length), states },
    formCoverage: rate(mapped, attempts.length),
  };
}

function autonomousMetrics(submitted: readonly TelemetrySubmitted[]): AutonomousMetrics {
  const auto = submitted.filter((s) => s.submittedVia === "auto").length;
  const byNorthstar = submitted.filter(
    (s) => s.submittedVia === "auto" || s.submittedVia === "approved",
  ).length;
  return {
    autonomous: rate(auto, submitted.length),
    sentByNorthstar: rate(byNorthstar, submitted.length),
  };
}

// Groups by ATS code, in a fixed order: the ledger's list, then `none`, then `other`.
function byAts<T, M>(
  rows: readonly T[],
  atsOf: (row: T) => string | null,
  metrics: (rows: readonly T[]) => M,
): { ats: TelemetryAts; metrics: M }[] {
  const groups = new Map<TelemetryAts, T[]>();
  for (const row of rows) {
    const code = atsCode(atsOf(row));
    groups.set(code, [...(groups.get(code) ?? []), row]);
  }
  const order: TelemetryAts[] = [...SUBMISSION_ATS, "none", "other"];
  return order.flatMap((ats) => {
    const group = groups.get(ats);
    return group === undefined ? [] : [{ ats, metrics: metrics(group) }];
  });
}

export function runTelemetry(rows: TelemetryRows, days: number): RunTelemetry {
  return {
    days,
    capped: rows.capped,
    attempts: {
      ...attemptMetrics(rows.attempts),
      byAts: byAts(rows.attempts, (a) => a.ats, attemptMetrics),
    },
    submitted: {
      ...autonomousMetrics(rows.submitted),
      byAts: byAts(rows.submitted, (s) => s.ats, autonomousMetrics),
    },
  };
}
