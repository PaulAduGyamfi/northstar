import { z } from "zod";

// "Read your past job emails" on the metrics page (NS-510, DX-001): the words for reading the
// last nine months of Gmail with Paul's saved connection. The API answers counts and fixed codes
// only; these words never show an email's sender, subject or text.

export const BACKFILL_HEADING = "Read your past job emails";
export const BACKFILL_INTRO =
  "Northstar can look through the last nine months of your Gmail for jobs you applied to.";
export const BACKFILL_KEEPS =
  "It keeps what each job email meant, like a reply or a rejection. It never keeps the email itself.";
export const BACKFILL_FIRST = "First it only counts. Nothing costs money until you press Start.";
export const CHECK_LABEL = "Check my email";
export const START_LABEL = "Start";
export const NOT_NOW_LABEL = "Not now";
export const UNREACHABLE = "Northstar can't be reached right now. Try again in a moment.";
export const GOOGLE_PAGE = "/settings/google";

const READY = z.enum(["ok", "not_set_up", "no_key", "not_connected", "broken"]);
const PHASE = z.enum([
  "idle",
  "checking",
  "waiting",
  "running",
  "finished",
  "declined",
  "expired",
  "stopped",
]);
const STOP = z.enum(["paused", "gmail", "claude", "access", "failed"]);

export const BackfillView = z.object({
  ready: READY,
  phase: PHASE,
  estimate: z
    .object({
      jobEmails: z.number(),
      byRules: z.number(),
      forModel: z.number(),
      deferred: z.number(),
      estimatedUsd: z.number(),
    })
    .nullable(),
  counts: z
    .object({
      listed: z.number(),
      notJob: z.number(),
      ruleClassified: z.number(),
      modelClassified: z.number(),
      review: z.number(),
      deferred: z.number(),
      verificationSkipped: z.number(),
      costUsd: z.number().nullable(),
    })
    .nullable(),
  stop: STOP.nullable(),
});
export type BackfillView = z.infer<typeof BackfillView>;

// The page asks again while Northstar is working on it.
export const isMoving = (view: BackfillView): boolean =>
  view.phase === "checking" || view.phase === "running";

// What has to happen before a check can start, or null when one can. `link` goes to the page
// that fixes it.
export function readyLine(ready: BackfillView["ready"]): { text: string; link?: string } | null {
  switch (ready) {
    case "ok":
      return null;
    case "not_set_up":
      return { text: "Reading Gmail isn't set up on this computer yet." };
    case "no_key":
      return { text: "This needs your Claude key. Start Northstar again to be asked for it." };
    case "not_connected":
      return { text: "Connect Gmail and Calendar first.", link: GOOGLE_PAGE };
    case "broken":
      return { text: "Reconnect Gmail and Calendar first.", link: GOOGLE_PAGE };
  }
}

const emails = (n: number) => (n === 1 ? "1 job email" : `${n} job emails`);
const money = (usd: number) => `$${usd.toFixed(2)}`;

// Where the check or the run stands, in words.
export function phaseLines(view: BackfillView): string[] {
  const e = view.estimate;
  const c = view.counts;
  switch (view.phase) {
    case "idle":
      return [];
    case "checking":
      return ["Counting your job emails…"];
    case "waiting": {
      if (e === null) return [];
      const lines = [
        `Found ${emails(e.jobEmails)}. ${e.byRules} can be sorted for free.`,
        e.forModel === 0
          ? "None need Claude to read them."
          : `${e.forModel} need Claude to read them, for about ${money(e.estimatedUsd)}.`,
      ];
      if (e.deferred > 0) lines.push(`${e.deferred} more wait for another run.`);
      return lines;
    }
    case "running":
      return [
        "Sorting your job emails…",
        ...(c === null ? [] : [`${c.ruleClassified + c.modelClassified} sorted so far.`]),
      ];
    case "finished":
      return c === null ? ["Done."] : finishedLines(c);
    case "declined":
      return ["Nothing was sorted. Check again whenever you like."];
    case "expired":
      return ["Nothing was sorted: the count waited too long. Check again whenever you like."];
    case "stopped":
      return [stopLine(view.stop), ...(c === null ? [] : sortedLine(c))];
  }
}

function sortedLine(c: NonNullable<BackfillView["counts"]>): string[] {
  const sorted = c.ruleClassified + c.modelClassified;
  return sorted === 0 ? [] : [`${emails(sorted)} were sorted before it stopped, and kept.`];
}

function finishedLines(c: NonNullable<BackfillView["counts"]>): string[] {
  const lines = [
    `Done. Sorted ${emails(c.ruleClassified + c.modelClassified)}: ${c.ruleClassified} for free and ${c.modelClassified} by Claude.`,
  ];
  if (c.review > 0) lines.push(`${c.review} couldn't be sorted and were set aside.`);
  if (c.modelClassified > 0) {
    lines.push(
      c.costUsd === null
        ? "Northstar couldn't tell what it cost."
        : `It cost about ${money(c.costUsd)}.`,
    );
  }
  if (c.deferred > 0)
    lines.push(`${c.deferred} more wait for another run. Check again to sort them.`);
  return lines;
}

function stopLine(stop: BackfillView["stop"]): string {
  switch (stop) {
    case "paused":
      return "It stopped: reading Gmail or Claude is paused, or the spending limit was reached.";
    case "gmail":
      return "It stopped because Gmail didn't answer. Try again later.";
    case "claude":
      return "It stopped because Claude didn't answer. Try again later.";
    case "access":
      return "Northstar couldn't use your Gmail connection. Check it under Gmail and Calendar.";
    default:
      return "It stopped before it was done. Try again later.";
  }
}

// A refused button press, in words.
export function refusedWords(status: number, error: string | undefined): string {
  if (status === 401) return "Sign in again, then try once more.";
  if (error === "busy") return "Northstar is already looking. Its progress shows here.";
  if (error === "not_waiting") return "That count is no longer waiting. Check again.";
  const ready = READY.safeParse(error);
  if (ready.success) return readyLine(ready.data)?.text ?? UNREACHABLE;
  return UNREACHABLE;
}
