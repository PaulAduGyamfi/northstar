import { z } from "zod";
import { hoursWords } from "./time-to-apply";

// "Checks you passed yourself" on the metrics page (NS-602 slice 2): the API's
// `GET /pipeline/check-time` and the plain words it is shown in. How long a check only Paul could
// pass took, from its card opening to its closing, every close and those that went out. Too few
// reads "too few yet", never a time.

const count = z.number().int().min(0);
const minutes = z.number().int().min(0);
const Stat = z.object({
  n: count,
  enough: z.boolean(),
  p50Minutes: minutes.nullable(),
  p90Minutes: minutes.nullable(),
});
export type CheckTimeStat = z.infer<typeof Stat>;

export const CheckTimeBody = z.object({
  windowDays: count,
  minSample: count,
  closed: Stat,
  sent: Stat,
  open: count,
});
export type CheckTimeBody = z.infer<typeof CheckTimeBody>;

export const CHECK_TIME_HEADING = "Checks you passed yourself";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// A time in words, as the other times on this page read.
const words = (m: number): string => hoursWords(m / 60);

// One line: the usual time and the time nine in ten took, or how few there are.
export function checkLine(s: CheckTimeStat, what: string): string {
  if (s.n === 0) return `None ${what} yet.`;
  const counted = plural(s.n, "check", "checks");
  if (!s.enough || s.p50Minutes === null || s.p90Minutes === null) {
    return `${counted}, too few yet to say how long it usually takes.`;
  }
  return `Usually ${words(s.p50Minutes)}. Nine in ten took ${words(s.p90Minutes)} or less. (${counted})`;
}

export type CheckRow = { key: string; name: string; line: string };

// Every check that ended, then the ones whose application went out.
export function checkRows(body: CheckTimeBody): CheckRow[] {
  return [
    { key: "closed", name: "From the stop to done", line: checkLine(body.closed, "done") },
    { key: "sent", name: "Of those, sent", line: checkLine(body.sent, "sent") },
  ];
}

// The window, and the checks still waiting for Paul now.
export function checkWindowLine(body: CheckTimeBody): string {
  const waiting =
    body.open === 0
      ? "None is waiting for you now."
      : `${plural(body.open, "check is", "checks are")} waiting for you now.`;
  return `The last ${body.windowDays} days. ${waiting}`;
}
