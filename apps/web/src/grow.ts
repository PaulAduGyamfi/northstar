import { z } from "zod";

// The Grow tab (NS-214, GRW-005…007): the API's answer and the plain words it is shown in.
// Progress is counted, never shamed (UX-032): no "broken streak", "missed" or "behind" copy.

const Row = z.object({
  key: z.string(),
  name: z.string(),
  type: z.enum(["project", "course", "cert", "skill"]),
  status: z.enum(["active", "paused", "backlogged", "done"]),
  minutesThisWeek: z.number(),
  plannedMinutes: z.number(),
  daysSinceTouched: z.number().nullable(),
  atRisk: z.boolean(),
  streakWeeks: z.number(),
  percent: z.number().nullable(),
  percentPerWeekNeeded: z.number().nullable(),
});
export type GrowRow = z.infer<typeof Row>;

export const ReviewBody = z.object({
  weekStart: z.string(),
  moved: z.array(
    z.object({
      key: z.string(),
      name: z.string().nullable(),
      minutes: z.number(),
      plannedMinutes: z.number(),
    }),
  ),
  notReached: z.array(z.object({ key: z.string(), name: z.string().nullable() })),
});
export type ReviewView = z.infer<typeof ReviewBody>;

export const GrowBody = z.object({
  weekStart: z.string(),
  planStored: z.boolean(),
  tracks: z.array(Row),
  lastWeek: z.object({ weekStart: z.string(), review: ReviewBody.nullable() }),
});
export type GrowView = z.infer<typeof GrowBody>;

const TYPE_WORDS: Record<GrowRow["type"], string> = {
  project: "Project",
  course: "Course",
  cert: "Certification",
  skill: "Skill",
};

const STATUS_WORDS: Record<GrowRow["status"], string> = {
  active: "Active",
  paused: "Paused",
  backlogged: "In the backlog",
  done: "Done",
};

export type TrackCard = {
  key: string;
  name: string;
  kind: string;
  status: string;
  minutes: string;
  touched: string;
  // Each is shown only when it has something to say.
  atRisk: string | null;
  streak: string | null;
  percent: number | null;
  pace: string | null;
};

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

// One track's card, every status in words.
export function trackCard(row: GrowRow): TrackCard {
  return {
    key: row.key,
    name: row.name,
    kind: TYPE_WORDS[row.type],
    status: STATUS_WORDS[row.status],
    minutes:
      row.plannedMinutes > 0
        ? `${row.minutesThisWeek} of ${row.plannedMinutes} min this week`
        : `${row.minutesThisWeek} min this week, none planned`,
    touched:
      row.daysSinceTouched === null
        ? "Not worked on yet"
        : row.daysSinceTouched === 0
          ? "Last worked on today"
          : row.daysSinceTouched === 1
            ? "Last worked on yesterday"
            : `Last worked on ${days(row.daysSinceTouched)} ago`,
    atRisk: row.atRisk ? "At risk: it goes first in next week's plan" : null,
    streak:
      row.streakWeeks > 0
        ? `${row.streakWeeks === 1 ? "1 week" : `${row.streakWeeks} weeks`} in a row`
        : null,
    percent: row.percent,
    pace:
      row.percentPerWeekNeeded === null
        ? null
        : `Do about ${row.percentPerWeekNeeded}% of it each week to finish by your date`,
  };
}

const removedNotReached = (n: number): string[] =>
  n === 0
    ? []
    : [`${n === 1 ? "A skill" : `${n} skills`} you've since removed: not reached this week`];

// A review's plain lines: what moved, then what wasn't reached (never "missed").
export function reviewLines(review: ReviewView): string[] {
  // A removed track has no name: say so, never show its key (NS-301).
  const label = (_key: string, name: string | null) => name ?? "A skill you've since removed";
  return [
    ...review.moved.map(
      (m) =>
        `${label(m.key, m.name)}: ${m.minutes} ${
          m.plannedMinutes > 0 ? `of ${m.plannedMinutes} ` : ""
        }min`,
    ),
    ...review.notReached.flatMap((n) =>
      n.name === null ? [] : [`${n.name}: not reached this week`],
    ),
    // Removed skills not reached share one line, so two never read (or key) the same.
    ...removedNotReached(review.notReached.filter((n) => n.name === null).length),
  ];
}

// What an empty Grow tab says (NS-301): what it is for, and where skills come from. Since NS-324
// skills are added on "Your skills and projects", which the page links to under this line.
export const GROW_EMPTY =
  "Grow helps you set aside time each week for the skills you're building. It keeps count of the time you put in. You haven't added any skills yet.";

// "Monday, Nov 23" from the API's YYYY-MM-DD, read as a calendar day (weeks start on Monday, UTC),
// so the reader's time zone can't move it to Sunday. Anything else is shown as it came.
export function weekDay(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const day = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return isoDate;
  return day.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// The line under the heading: which week, and, before this week's plan exists, that planned
// minutes are only an estimate. No "UTC" and no "stored" (NS-301).
export function weekLine(weekStart: string, planStored: boolean): string {
  const week = `This week, from ${weekDay(weekStart)}.`;
  return planStored ? week : `${week} Planned time is an estimate until this week's plan is made.`;
}

// What each refusal from the Grow endpoints means, in plain words.
export const GROW_MESSAGES: Record<string, string> = {
  unknown_track: "That skill isn't one of yours any more. Reload the page.",
  invalid_input: "Minutes must be 1 to 600, and the percent 0 to 100.",
  no_plan:
    "Last week had no plan, so there's nothing to review. Press Plan my week at the start of each week.",
  unavailable: "Northstar couldn't save that right now. Try again.",
  unauthenticated: "You've been signed out. Sign in again.",
};

// The message for an API refusal code; anything unknown gets a plain retry.
export const growMessage = (code: unknown): string =>
  typeof code === "string" && code in GROW_MESSAGES
    ? (GROW_MESSAGES[code] as string)
    : "That didn't work. Try again.";

// A check-in's body from the form's fields, or null when they don't make one.
export function checkInBody(
  fields: { key: string; minutes: string; percent: string },
  idempotencyKey: string,
): { key: string; minutes: number; percent: number | null; idempotencyKey: string } | null {
  const minutes = /^\d{1,3}$/.test(fields.minutes.trim()) ? Number(fields.minutes) : Number.NaN;
  const rawPercent = fields.percent.trim();
  const percent = rawPercent === "" ? null : Number(rawPercent);
  if (fields.key === "" || !(minutes >= 1 && minutes <= 600)) return null;
  if (percent !== null && !(Number.isFinite(percent) && percent >= 0 && percent <= 100)) {
    return null;
  }
  return { key: fields.key, minutes, percent, idempotencyKey };
}
