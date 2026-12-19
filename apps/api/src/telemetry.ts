import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Run telemetry (NS-546, ADR-0087): how well Northstar's own submissions go, as rates over the
// session's candidate's submission ledger, derived on read. Read-only and session only; bin.ts
// wires packages/db's reader and packages/funnel's `runTelemetry`, tests fake them. Numbers and
// fixed codes only: never a label, value, URL or name.

// The codes are copied from packages/funnel and packages/domain so this file needs neither at run
// time; bin.ts returns funnel's `RunTelemetry` here, so a drift fails typecheck.
const ATS = [
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
  "generic",
  "none",
  "other",
] as const;
const count = z.number().int().min(0);
const share = z.number().min(0).max(1);

// The domain's `Rate`: no number under the minimum sample (20), only `enough: false`.
const Rate = z.object({
  k: count,
  n: count,
  enough: z.boolean(),
  rate: share.nullable(),
  low: share.nullable(),
  high: share.nullable(),
});

const AttemptMetrics = z.object({
  verifiedSubmit: Rate.extend({ dom: count, mail: count }),
  silentFailure: Rate.extend({
    states: z.object({
      open: count,
      paul_said_sent: count,
      not_sent: count,
      gave_up: count,
      other: count,
    }),
  }),
  formCoverage: Rate,
});

const AutonomousMetrics = z.object({ autonomous: Rate, sentByNorthstar: Rate });

export const TelemetryBody = z.object({
  days: z.number().int().min(7).max(365),
  capped: z.boolean(),
  attempts: AttemptMetrics.extend({
    byAts: z.array(z.object({ ats: z.enum(ATS), metrics: AttemptMetrics })),
  }),
  submitted: AutonomousMetrics.extend({
    byAts: z.array(z.object({ ats: z.enum(ATS), metrics: AutonomousMetrics })),
  }),
});
export type TelemetryBody = z.infer<typeof TelemetryBody>;

export type TelemetryPorts = {
  // The session's candidate's telemetry over the last `days` days (the default when absent).
  read: (days: number | undefined) => Promise<TelemetryBody>;
};

export function telemetryEndpoints(ports: TelemetryPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/telemetry",
    auth: "session",
    // The window in whole days, 7 to 365; 90 when absent (ADR-0087 item 2).
    input: z.object({ days: z.coerce.number().int().min(7).max(365).optional() }),
    output: TelemetryBody,
    handler: async ({ days }, { span }) => {
      // A failed read is unreadable, never rates of zero that look like no submissions.
      try {
        const body = await ports.read(days);
        span.setAttribute("northstar.telemetry.attempts", body.attempts.verifiedSubmit.n);
        span.setAttribute("northstar.telemetry.capped", body.capped);
        return { ok: true, body };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute(
          "northstar.telemetry.error",
          error instanceof Error ? error.name : "unknown",
        );
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
