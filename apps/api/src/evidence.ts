import {
  DIAGNOSTIC_OUTCOMES,
  DIAGNOSTIC_STEPS,
  NEEDS_HUMAN_REASONS,
  SUBMISSION_ATS,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The failure-evidence export (NS-550, ADR-0089): one bundle of codes, counts, SHA-256s and times
// about the session's candidate's stopped submissions, for an engineer helping Paul. Session only,
// built on read and never stored. bin.ts wires packages/db's reader and recorder and
// packages/funnel's `failureEvidence`; tests fake them. The answer is checked here against the
// fixed code lists again, so nothing but codes, hashes and times can leave, whatever a port returns.

const OTHER = "other";
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Iso = z.string().datetime();
const count = z.number().int().min(0);
// Counts keyed by codes only (`<step>:<outcome>` for steps).
const Counts = z.record(z.string().regex(/^[a-z_]+(:[a-z_]+)?$/), count);

// The handoff outcome codes (packages/db's HANDOFF_OUTCOMES), copied so this file needs no
// database code at run time; bin.ts returns funnel's type here, so a drift fails typecheck.
const HANDOFF = [
  "submitted",
  "gave_up",
  "account_ready",
  "retry",
  "retry_not_sent",
  "mail_confirmed",
  "open",
] as const;

const Item = z
  .object({
    ref: Sha256,
    ats: z.enum([...SUBMISSION_ATS, OTHER]),
    reason: z.enum([...NEEDS_HUMAN_REASONS, OTHER]),
    steps: z.array(
      z
        .object({
          step: z.enum([...DIAGNOSTIC_STEPS, OTHER]),
          outcome: z.enum([...DIAGNOSTIC_OUTCOMES, OTHER]),
        })
        .strict(),
    ),
    screenshotSha256: Sha256.nullable(),
    pressed: z.boolean(),
    handoffOutcome: z.enum([...HANDOFF, OTHER]).nullable(),
    startedAt: Iso,
    finishedAt: Iso.nullable(),
  })
  .strict();

export const EvidenceBody = z
  .object({
    format: z.literal("northstar.failure-evidence/1"),
    generatedAt: Iso,
    window: z.object({ days: z.number().int().min(7).max(365), since: Iso }).strict(),
    capped: z.boolean(),
    stoppedInWindow: count,
    totals: z
      .object({
        items: count,
        byReason: Counts,
        byAts: Counts,
        byStepOutcome: Counts,
        byHandoffOutcome: Counts,
        pressed: count,
        withScreenshot: count,
      })
      .strict(),
    items: z.array(Item).max(500),
    bundleSha256: Sha256,
  })
  .strict();
export type EvidenceBody = z.infer<typeof EvidenceBody>;

export type EvidencePorts = {
  // Builds the session's candidate's bundle over the last `days` days (the default when absent)
  // and records its `evidence.exported` event. Throws, recording nothing, when either fails.
  exportBundle: (days: number | undefined) => Promise<EvidenceBody>;
};

export function evidenceEndpoints(ports: EvidencePorts): AnyEndpoint[] {
  const exportEvidence = endpoint({
    method: "POST",
    path: "/evidence/export",
    auth: "session",
    // The window in whole days, 7 to 365; 30 when absent (ADR-0089 item 3).
    input: z.object({ days: z.number().int().min(7).max(365).optional() }).strict(),
    output: EvidenceBody,
    handler: async ({ days }, { span }) => {
      try {
        const body = await ports.exportBundle(days);
        span.setAttribute("northstar.evidence.items", body.items.length);
        span.setAttribute("northstar.evidence.capped", body.capped);
        return { ok: true, body };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute(
          "northstar.evidence.error",
          error instanceof Error ? error.name : "unknown",
        );
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [exportEvidence];
}
