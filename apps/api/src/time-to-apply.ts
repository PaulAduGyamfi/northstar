import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Time to apply (NS-568, SRC-014) for the metrics page: how long each stage from a job's posting
// to its send took, with the wait for Paul's approval on its own. Read-only and session only;
// bin.ts wires the read and `timeToApplySummary` over the session's own candidate, tests fake it.
// Counts and hours only: nothing personal.

const count = z.number().int().min(0);
const hours = z.number().min(0);

const Stat = z.object({
  n: count,
  // False below the minimum sample: then both times are null and the page says "too few yet".
  enough: z.boolean(),
  p50Hours: hours.nullable(),
  p90Hours: hours.nullable(),
});

export const TimeToApplyBody = z.object({
  windowDays: count,
  minSample: count,
  skipped: count,
  stages: z.array(z.object({ stage: z.enum(["detect", "prepare", "send", "total"]), stat: Stat })),
  approval: z.object({
    all: Stat,
    byApprover: z.object({ paul: Stat, rule: Stat }),
    waiting: z.object({ count, oldestHours: hours.nullable() }),
  }),
});
export type TimeToApplyBody = z.infer<typeof TimeToApplyBody>;

export type TimeToApplyPorts = {
  // The session's candidate's summary over the window, built from storage now.
  read: () => Promise<TimeToApplyBody>;
};

export function timeToApplyEndpoints(ports: TimeToApplyPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/time-to-apply",
    auth: "session",
    input: z.object({}),
    output: TimeToApplyBody,
    handler: async (_input, { span }) => {
      // A failed read is unreadable, never a summary of zeros that looks like nothing happened.
      try {
        return { ok: true, body: await ports.read() };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute("time_to_apply.error", error instanceof Error ? error.name : "unknown");
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
