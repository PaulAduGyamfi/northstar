import { z } from "zod";
import type { QueueItem } from "./approvals";

// A prep plan as the Queue shows it before Paul approves it (NS-241 slice 6, CAL-003): the API's
// GET /approvals/prep-plan answer, and its lines in words. Times are shown in the zone given
// (the browser's own), so Paul reads them as his calendar will.

// ISO times only: anything else is "couldn't be read", never a render-time RangeError.
const Interval = z.object({ start: z.iso.datetime(), end: z.iso.datetime() });

export const PrepPlanBody = z.object({
  interview: Interval,
  blocks: z.array(Interval.extend({ kind: z.enum(["prep", "warm_up"]) })),
  rescheduled: z.boolean(),
});
export type PrepPlanBody = z.infer<typeof PrepPlanBody>;

// Which Queue items get "Show the plan": only a prep plan's request (slice 6's follow-up).
// Typed by the queue's own kinds, so a renamed kind fails to compile instead of hiding the view.
export function hasPlanPreview(kind: QueueItem["kind"]): boolean {
  return kind === "prep_plan";
}

const BLOCK_WORDS: Record<PrepPlanBody["blocks"][number]["kind"], string> = {
  prep: "Prep",
  warm_up: "Warm-up",
};

export const RESCHEDULED_LINE =
  "The interview moved after this plan was made: reject it, and Northstar plans prep for the new time next time.";

// "Tue, Dec 1, 10:00 AM" in the given zone, as Interviews and the rest of the app say times (#794).
function dayAndTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
  }).format(new Date(iso));
}

function timeOnly(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
  }).format(new Date(iso));
}

// The interview first, then each block in time order, then the rescheduled warning when set.
export function prepPlanLines(plan: PrepPlanBody, timeZone: string): string[] {
  const lines = [`Interview: ${dayAndTime(plan.interview.start, timeZone)}`];
  const blocks = [...plan.blocks].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (blocks.length === 0) lines.push("No prep blocks fit before this interview.");
  for (const b of blocks) {
    lines.push(
      `${BLOCK_WORDS[b.kind]}: ${dayAndTime(b.start, timeZone)} to ${timeOnly(b.end, timeZone)}`,
    );
  }
  if (plan.rescheduled) lines.push(RESCHEDULED_LINE);
  return lines;
}
