import { z } from "zod";
import type { QueueItem } from "./approvals";

// A prep plan as the Queue shows it before Paul approves it (NS-241 slice 6, CAL-003): the API's
// GET /approvals/prep-plan answer, and its lines in words. Times are shown in the zone given
// (the browser's own), so Paul reads them as his calendar will.

// ISO times only: anything else is "couldn't be read", never a render-time RangeError.
const Interval = z.object({ start: z.iso.datetime(), end: z.iso.datetime() });

// Why each block landed where it did (NS-412), and why any prep is missing; null on plans stored
// before, or left out by an older API. The codes match PREP_BLOCK_REASONS and the missing reasons in packages/domain.
const BlockReason = z.enum([
  "start_of_hours",
  "after_busy",
  "after_other_block",
  "after_now",
  "first_free",
]);

export const PrepPlanBody = z.object({
  interview: Interval,
  blocks: z.array(
    Interval.extend({
      kind: z.enum(["prep", "warm_up"]),
      reason: BlockReason.nullable().optional(),
    }),
  ),
  missingReason: z.enum(["no_time_left", "no_free_time"]).nullable().optional(),
  warmUpMissingReason: z.enum(["passed", "busy"]).nullable().optional(),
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

// Each reason in plain words, after the block's time.
const REASON_WORDS: Record<z.infer<typeof BlockReason>, string> = {
  start_of_hours: "when your working hours start that day",
  after_busy: "your first free time after something on your calendar, with a gap",
  after_other_block: "right after your other prep block, the only free day left",
  after_now: "the first free time from now",
  first_free: "your first free time that day",
};

export const NO_TIME_LEFT_LINE =
  "Some prep didn't fit: the interview is too soon for working hours before it.";
export const NO_FREE_TIME_LINE =
  "Some prep didn't fit: your working hours before the interview are full.";
export const WARM_UP_PASSED_LINE = "No warm-up: its time, an hour before, has passed.";
export const WARM_UP_BUSY_LINE = "No warm-up: something is on your calendar an hour before.";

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
    // The warm-up's place is fixed (an hour before); a prep block says why when the plan knows.
    const why = b.kind === "prep" && b.reason ? `, ${REASON_WORDS[b.reason]}` : "";
    lines.push(
      `${BLOCK_WORDS[b.kind]}: ${dayAndTime(b.start, timeZone)} to ${timeOnly(b.end, timeZone)}${why}`,
    );
  }
  if (plan.missingReason === "no_time_left") lines.push(NO_TIME_LEFT_LINE);
  if (plan.missingReason === "no_free_time") lines.push(NO_FREE_TIME_LINE);
  if (plan.warmUpMissingReason === "passed") lines.push(WARM_UP_PASSED_LINE);
  if (plan.warmUpMissingReason === "busy") lines.push(WARM_UP_BUSY_LINE);
  if (plan.rescheduled) lines.push(RESCHEDULED_LINE);
  return lines;
}
