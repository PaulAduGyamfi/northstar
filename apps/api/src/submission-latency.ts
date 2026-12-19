import { LATENCY_OUTCOMES, SUBMISSION_ATS, TIERS } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// How long sending takes (NS-547, OBV-004) for the metrics page: per tier and per job site, the
// count and, from MIN_SAMPLE runs, the median and 90th percentile in seconds. Read-only and
// session only; bin.ts wires the ledger read and `latencySummary` over the session's own
// candidate, tests fake it. Codes, counts and seconds only: nothing personal.

const count = z.number().int().min(0);
const seconds = z.number().min(0);

const Stat = z.object({
  n: count,
  // False below the minimum sample: then both times are null and the page says "too few yet".
  enough: z.boolean(),
  p50Seconds: seconds.nullable(),
  p90Seconds: seconds.nullable(),
});
const Outcomes = z.object(
  Object.fromEntries(LATENCY_OUTCOMES.map((o) => [o, Stat])) as Record<
    (typeof LATENCY_OUTCOMES)[number],
    typeof Stat
  >,
);

export const LatencyBody = z.object({
  windowDays: count,
  minSample: count,
  skipped: count,
  tiers: z.array(z.object({ tier: z.enum(TIERS), noPath: z.boolean(), outcomes: Outcomes })),
  sites: z.array(
    z.object({ ats: z.enum(SUBMISSION_ATS), tier: z.enum(TIERS), outcomes: Outcomes }),
  ),
});
export type LatencyBody = z.infer<typeof LatencyBody>;

export type LatencyPorts = {
  // The session's candidate's summary over the window, built from the ledger now.
  read: () => Promise<LatencyBody>;
};

export function latencyEndpoints(ports: LatencyPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/latency",
    auth: "session",
    input: z.object({}),
    output: LatencyBody,
    handler: async (_input, { span }) => {
      // A failed read is unreadable, never a summary of zeros that looks like nothing was sent.
      try {
        return { ok: true, body: await ports.read() };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute("latency.error", error instanceof Error ? error.name : "unknown");
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
