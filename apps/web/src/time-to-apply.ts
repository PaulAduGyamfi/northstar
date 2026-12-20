import { z } from "zod";

// "Time to apply" on the metrics page (NS-568, SRC-014): the API's `GET /pipeline/time-to-apply`
// and the plain words it is shown in. The wait for Paul's OK comes first and on its own, so he can
// see when he is the bottleneck. A stage with too few applications says "too few yet", never a
// time, and an unknown stage is left out, never shown raw.

const count = z.number().int().min(0);
const hours = z.number().min(0);
const Stat = z.object({
  n: count,
  enough: z.boolean(),
  p50Hours: hours.nullable(),
  p90Hours: hours.nullable(),
});
export type StageStat = z.infer<typeof Stat>;

export const TimeToApplyBody = z.object({
  windowDays: count,
  minSample: count,
  skipped: count,
  // Stages are read as text: an unknown one is left out by the words below, never a failed page.
  stages: z.array(z.object({ stage: z.string(), stat: Stat })),
  approval: z.object({
    all: Stat,
    byApprover: z.object({ paul: Stat, rule: Stat }),
    waiting: z.object({ count, oldestHours: hours.nullable() }),
  }),
});
export type TimeToApplyBody = z.infer<typeof TimeToApplyBody>;

export const TIME_TO_APPLY_HEADING = "Time to apply";
export const APPROVAL_HEADING = "Waiting for your OK";

// Each stage in words. A stage not named here is left out.
export const STAGE_WORDS: Readonly<Record<string, string>> = {
  detect: "From posting to Northstar finding it",
  prepare: "From finding it to the application being ready",
  send: "From your OK to sent",
  total: "From posting to sent, start to finish",
};

// A time in words, rounded the way a person would say it: minutes, then hours, then days.
export function hoursWords(h: number): string {
  // Rounded to 60 minutes reads as an hour, never "about 60 minutes".
  if (Math.round(h * 60) < 60) {
    const minutes = Math.round(h * 60);
    if (minutes < 1) return "under a minute";
    return minutes === 1 ? "about 1 minute" : `about ${minutes} minutes`;
  }
  if (h < 48) {
    const rounded = Math.round(h * 10) / 10;
    return rounded === 1 ? "about 1 hour" : `about ${rounded} hours`;
  }
  const days = Math.round((h / 24) * 10) / 10;
  return `about ${days} days`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// One line for a stage: its usual time and the time nine in ten took, or how few there are.
export function statLine(s: StageStat, what: string): string {
  if (s.n === 0) return `None ${what} yet.`;
  const counted = `${plural(s.n, "application", "applications")}`;
  if (!s.enough || s.p50Hours === null || s.p90Hours === null) {
    return `${counted}, too few yet to say how long it usually takes.`;
  }
  return `Usually ${hoursWords(s.p50Hours)}. Nine in ten took ${hoursWords(s.p90Hours)} or less. (${counted})`;
}

export type StageRow = { key: string; name: string; line: string };

// The wait for an OK, on its own: all approvals, then yours and a rule's apart, so a rule's
// instant approvals never hide how long you take.
export function approvalRows(body: TimeToApplyBody): StageRow[] {
  const { all, byApprover } = body.approval;
  return [
    { key: "all", name: "From ready to approved", line: statLine(all, "approved") },
    { key: "paul", name: "Approved by you", line: statLine(byApprover.paul, "approved by you") },
    {
      key: "rule",
      name: "Approved by a rule",
      line: statLine(byApprover.rule, "approved by a rule"),
    },
  ];
}

// What waits for Paul now.
export function waitingLine(body: TimeToApplyBody): string {
  const { count: n, oldestHours } = body.approval.waiting;
  if (n === 0) return "Nothing is waiting for your OK.";
  const waiting = `${plural(n, "application is", "applications are")} ready and waiting for your OK`;
  if (oldestHours === null) return `${waiting}.`;
  return `${waiting}. The oldest has waited ${hoursWords(oldestHours)}.`;
}

// The other stages, in the API's order, each in words; an unknown stage is left out.
export function stageRows(body: TimeToApplyBody): StageRow[] {
  return body.stages.flatMap((s) => {
    const name = Object.hasOwn(STAGE_WORDS, s.stage) ? STAGE_WORDS[s.stage] : undefined;
    if (name === undefined) return [];
    return [{ key: s.stage, name, line: statLine(s.stat, "measured") }];
  });
}

export function ttaWindowLine(body: TimeToApplyBody): string {
  return `Applications started in the last ${body.windowDays} days.`;
}

// Applications whose times didn't add up are left out, and said so, never hidden.
export function ttaSkippedLine(body: TimeToApplyBody): string | null {
  if (body.skipped === 0) return null;
  return `${plural(body.skipped, "application", "applications")} had times out of order, so those times are left out.`;
}
