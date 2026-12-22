import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// How long a person's check takes (NS-602 slice 2) for the metrics page: the time from a check
// stop's card opening to its closing, all closes and those that went out, and the cards still
// open. Read-only and session only; bin.ts wires the read and `checkTimeSummary` over the
// session's own candidate, tests fake it. Counts and minutes only: nothing personal.

const count = z.number().int().min(0);
const minutes = z.number().int().min(0);

const Stat = z.object({
  n: count,
  // False below the minimum sample: then both times are null and the page says "too few yet".
  enough: z.boolean(),
  p50Minutes: minutes.nullable(),
  p90Minutes: minutes.nullable(),
});

export const CheckTimeBody = z.object({
  windowDays: count,
  minSample: count,
  closed: Stat,
  sent: Stat,
  open: count,
});
export type CheckTimeBody = z.infer<typeof CheckTimeBody>;

export type CheckTimePorts = {
  // The session's candidate's summary over the window, built from storage now.
  read: () => Promise<CheckTimeBody>;
};

export function checkTimeEndpoints(ports: CheckTimePorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/check-time",
    auth: "session",
    input: z.object({}),
    output: CheckTimeBody,
    handler: async (_input, { span }) => {
      // A failed read is unreadable, never a summary of zeros that looks like nothing happened.
      try {
        return { ok: true, body: await ports.read() };
      } catch (error) {
        // The error's class only: a database error's message can quote a row.
        span.setAttribute("check_time.error", error instanceof Error ? error.name : "unknown");
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
