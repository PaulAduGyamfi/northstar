import { createHash } from "node:crypto";
import { type EvidenceRows, HANDOFF_OUTCOMES } from "@northstar/db";
import {
  canonicalJson,
  DIAGNOSTIC_OUTCOMES,
  DIAGNOSTIC_STEPS,
  MAX_TRACE_STEPS,
  NEEDS_HUMAN_REASONS,
  SUBMISSION_ATS,
} from "@northstar/domain";

// The failure-evidence bundle (NS-550, ADR-0089): what an engineer helping Paul may see about
// stopped submissions. Pure code over the reader's rows. Every text field is a code from a fixed
// list (anything else reads `other`, so a stray value never passes through as text), a SHA-256 or
// a time. No raw id leaves: each submission is named by its id's SHA-256, which Paul can match to
// his own row and the engineer can't reverse.

export const EVIDENCE_FORMAT = "northstar.failure-evidence/1";

// The window: 30 days unless the caller asks for 7 to 365 (ADR-0089 item 3).
export const EVIDENCE_DEFAULT_DAYS = 30;
export const EVIDENCE_MIN_DAYS = 7;
export const EVIDENCE_MAX_DAYS = 365;

// The start of the window `days` long ending at `now`, the days held to their bounds.
export function evidenceWindow(
  now: Date,
  days: number = EVIDENCE_DEFAULT_DAYS,
): { days: number; since: Date } {
  const whole = Number.isInteger(days) ? days : EVIDENCE_DEFAULT_DAYS;
  const held = Math.min(EVIDENCE_MAX_DAYS, Math.max(EVIDENCE_MIN_DAYS, whole));
  return { days: held, since: new Date(now.getTime() - held * 86_400_000) };
}

export type EvidenceStep = { step: string; outcome: string };

export type EvidenceItem = {
  ref: string;
  ats: string;
  reason: string;
  steps: EvidenceStep[];
  screenshotSha256: string | null;
  pressed: boolean;
  handoffOutcome: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export type EvidenceTotals = {
  items: number;
  byReason: Record<string, number>;
  byAts: Record<string, number>;
  // Keyed `<step>:<outcome>`.
  byStepOutcome: Record<string, number>;
  byHandoffOutcome: Record<string, number>;
  pressed: number;
  withScreenshot: number;
};

export type FailureEvidence = {
  format: typeof EVIDENCE_FORMAT;
  generatedAt: string;
  window: { days: number; since: string };
  capped: boolean;
  // Every stopped attempt in the window, though at most the cap are items.
  stoppedInWindow: number;
  totals: EvidenceTotals;
  items: EvidenceItem[];
  // The SHA-256 of everything above as canonical JSON (keys sorted at every level, the domain's
  // `canonicalJson`): to check a copy, drop this field, hash the rest the same way and compare it
  // with the export's `evidence.exported` event. Key order in a file never matters.
  bundleSha256: string;
};

const SHA256 = /^[0-9a-f]{64}$/;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// A value from a fixed list, else `other`.
function code(list: readonly string[], value: unknown): string {
  return typeof value === "string" && list.includes(value) ? value : "other";
}

// The stored steps as codes. Anything that isn't a list of objects reads as no steps; the
// database already holds them to the lists, so `other` only shows a row it never should have.
function stepsOf(raw: unknown): EvidenceStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TRACE_STEPS).map((s) => {
    const o = typeof s === "object" && s !== null ? (s as Record<string, unknown>) : {};
    return { step: code(DIAGNOSTIC_STEPS, o.step), outcome: code(DIAGNOSTIC_OUTCOMES, o.outcome) };
  });
}

// Counts by key, sorted for a reader's eye (the hash sorts keys itself).
function tally(keys: string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function failureEvidence(read: EvidenceRows, now: Date, days: number): FailureEvidence {
  const window = evidenceWindow(now, days);
  const items: EvidenceItem[] = read.rows.map((r) => ({
    ref: sha256(r.submissionId),
    ats: code(SUBMISSION_ATS, r.ats),
    reason: code(NEEDS_HUMAN_REASONS, r.reason),
    steps: stepsOf(r.steps),
    screenshotSha256:
      r.screenshotSha256 !== null && SHA256.test(r.screenshotSha256) ? r.screenshotSha256 : null,
    pressed: r.pressed,
    handoffOutcome:
      r.handoffOutcome === null ? null : code([...HANDOFF_OUTCOMES, "open"], r.handoffOutcome),
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  }));
  const totals: EvidenceTotals = {
    items: items.length,
    byReason: tally(items.map((i) => i.reason)),
    byAts: tally(items.map((i) => i.ats)),
    byStepOutcome: tally(items.flatMap((i) => i.steps.map((s) => `${s.step}:${s.outcome}`))),
    byHandoffOutcome: tally(items.map((i) => i.handoffOutcome ?? "none")),
    pressed: items.filter((i) => i.pressed).length,
    withScreenshot: items.filter((i) => i.screenshotSha256 !== null).length,
  };
  const body: Omit<FailureEvidence, "bundleSha256"> = {
    format: EVIDENCE_FORMAT,
    generatedAt: now.toISOString(),
    window: { days: window.days, since: window.since.toISOString() },
    capped: read.capped,
    stoppedInWindow: read.stoppedInWindow,
    totals,
    items,
  };
  return { ...body, bundleSha256: sha256(canonicalJson(body)) };
}
