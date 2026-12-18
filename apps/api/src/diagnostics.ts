import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Search diagnostics (NS-509, DX-003/004/005/013) for the metrics page: the funnel report from
// the stored Gmail backfill and tracker rows, the hypothesis board and the top diagnosis, as codes
// and counts only. Read-only and session only; bin.ts wires packages/funnel over the session's own
// candidate, tests fake it. The page words every code; an unknown one is left out there.

// The stage, step and channel codes are copied from packages/funnel and packages/db so this file
// needs neither at run time; bin.ts returns funnel's `Diagnostics` here, so a drift fails typecheck.
const STAGES = ["applied", "responded", "screen", "technical", "onsite", "offer"] as const;
const STEP_KEYS = [
  "applied>responded",
  "responded>screen",
  "screen>technical",
  "technical>onsite",
  "onsite>offer",
] as const;
const share = z.number().min(0).max(1);
const count = z.number().int().min(0);

const Basis = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("needs"),
    data: z.enum(["posting_dates", "fit_scores", "gap_test", "market"]),
  }),
  z.object({ kind: z.literal("fast_rejections"), fast: count, timed: count }),
  z.object({ kind: z.literal("cold"), cold: count, known: count }),
  z.object({
    kind: z.literal("steps"),
    steps: z.array(z.enum(STEP_KEYS)),
    verdict: z.enum(["leakiest", "at_baseline", "unclear"]),
  }),
  z.object({ kind: z.literal("facts"), mismatches: count.nullable() }),
]);

export const DiagnosticsBody = z.object({
  total: count,
  tooNew: count,
  tooNewDays: count,
  minSample: count,
  stages: z.object(
    Object.fromEntries(STAGES.map((s) => [s, count])) as Record<
      (typeof STAGES)[number],
      typeof count
    >,
  ),
  steps: z.array(
    z.object({
      key: z.enum(STEP_KEYS),
      n: count,
      k: count,
      // Null under the minimum sample: the page says "Too few yet", never a rate.
      rate: share.nullable(),
      low: share.nullable(),
      high: share.nullable(),
      baseline: share,
      status: z.enum(["insufficient", "below", "ok"]),
    }),
  ),
  leakiest: z.enum(STEP_KEYS).nullable(),
  latency: z.object({ lt24h: count, d1to7: count, gt7d: count, never: count }),
  fastShare: share.nullable(),
  knockout: z.boolean(),
  channels: z.array(
    z.object({
      channel: z.enum(["cold", "referral", "outreach", "recruiter_inbound"]),
      applications: count,
      responded: count,
    }),
  ),
  hypotheses: z.array(
    z.object({
      id: z.string().regex(/^H\d{1,2}$/),
      status: z.enum(["supported", "weakened", "untested"]),
      basis: Basis,
    }),
  ),
  diagnosis: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("hypothesis"), id: z.string().regex(/^H\d{1,2}$/) }),
    z.object({ kind: z.literal("step"), step: z.enum(STEP_KEYS) }),
    z.object({ kind: z.literal("none") }),
  ]),
});
export type DiagnosticsBody = z.infer<typeof DiagnosticsBody>;

export type DiagnosticsPorts = {
  // The session's candidate's diagnostics, built from what is stored now.
  read: () => Promise<DiagnosticsBody>;
};

export function diagnosticsEndpoints(ports: DiagnosticsPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/diagnostics",
    auth: "session",
    input: z.object({}),
    output: DiagnosticsBody,
    handler: async (_input, { span }) => {
      // A failed read is unreadable, never a funnel of zeros that looks like no applications.
      try {
        return { ok: true, body: await ports.read() };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute("diagnostics.error", error instanceof Error ? error.name : "unknown");
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
