// Interview prep (NS-170, CAL-003/004), slice 1: the prep blocks Northstar proposes before an
// interview and the reminder times. Plain code, no model, no I/O: it proposes and never writes.
// Writing a block to the calendar goes through the Approval Gate later (ADR-0002, ADR-0026).

// The interview formats detection names (NS-240), the same list as @northstar/inbox's
// `InterviewFormat`: the database stores only these.
export const INTERVIEW_FORMATS = [
  "phone_screen",
  "technical",
  "system_design",
  "behavioral",
  "onsite",
  "other",
] as const;
export type InterviewFormatCode = (typeof INTERVIEW_FORMATS)[number];

const MINUTE = 60_000;
// CAL-003's default prep: 2 × 45 minutes in the 3 days before, and a 15-minute warm-up 1 hour
// before.
export const PREP_BLOCKS = 2;
export const PREP_MINUTES = 45;
export const PREP_DAYS = 3;
export const WARM_UP_MINUTES = 15;
export const WARM_UP_LEAD_MINUTES = 60;
// Time to switch between a prep block and anything else Paul has on (NS-359): a block starts at
// least this long after busy time ends and ends at least this long before the next begins.
// `funnel prep` passes it by default (PREP_BUFFER_MINUTES); the planner's own default is no buffer.
export const PREP_BUFFER_MINUTES = 15;
export const MAX_PREP_BUFFER_MINUTES = 120;
// Blocks start on a quarter-hour grid, so proposals read like times a person would pick.
const GRID_MINUTES = 15;

export type PrepInterval = { start: Date; end: Date };

export type PrepInput = {
  interview: PrepInterval;
  // Paul's busy time (other events, growth blocks). Touching ends don't overlap.
  busy: readonly PrepInterval[];
  // Minutes after local midnight in `timeZone`; start before end.
  workingHours: { start: number; end: number };
  timeZone: string;
  now: Date;
  // Whole minutes, 0 to MAX_PREP_BUFFER_MINUTES; none when left out.
  bufferMinutes?: number;
};

// Why a prep block starts when it does (NS-412), one fixed code per block, so To approve can say
// it in plain words. Codes only: never a busy event's title or time.
// - start_of_hours: the first quarter hour of working hours that day.
// - after_busy: the first free quarter hour after something busy (and its buffer).
// - after_other_block: right after the other prep block, when both share the one free day.
// - after_now: the first quarter hour from now, when planning started that day.
// - first_free: the first free quarter hour that day, for any other reason.
export const PREP_BLOCK_REASONS = [
  "start_of_hours",
  "after_busy",
  "after_other_block",
  "after_now",
  "first_free",
] as const;
export type PrepBlockReason = (typeof PREP_BLOCK_REASONS)[number];

// Why blocks are missing (NS-412): no working time was left before the interview at all, or there
// was some but it was all busy.
export const PREP_MISSING_REASONS = ["no_time_left", "no_free_time"] as const;
export type PrepMissingReason = (typeof PREP_MISSING_REASONS)[number];

// Why the warm-up is missing: its time has passed, or something busy covers it.
export const WARM_UP_MISSING_REASONS = ["passed", "busy"] as const;
export type WarmUpMissingReason = (typeof WARM_UP_MISSING_REASONS)[number];

export type PrepPlan = {
  blocks: PrepInterval[];
  // One reason per block, in the blocks' order (NS-412).
  blockReasons: PrepBlockReason[];
  warmUp: PrepInterval | null;
  // How many of the PREP_BLOCKS couldn't be placed; never shortened or forced.
  missingPrep: number;
  // Why, when any is missing; null when none is.
  missingReason: PrepMissingReason | null;
  warmUpMissing: boolean;
  warmUpMissingReason: WarmUpMissingReason | null;
};

const validDate = (d: Date) => d instanceof Date && !Number.isNaN(d.getTime());

// Half-open intervals: [a, b) and [c, d) overlap only when each starts before the other ends.
const overlaps = (a: PrepInterval, b: PrepInterval) =>
  a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();

// The local date and minute of `at` in the zone. Each time is converted on its own, so a
// daylight-saving shift moves working hours with the clock.
function localTime(format: Intl.DateTimeFormat, at: Date) {
  const parts = format.formatToParts(at);
  const get = (type: string) => {
    const value = parts.find((p) => p.type === type)?.value;
    // Intl always gives these parts; a missing one must not quietly read as minute 0.
    if (value === undefined) throw new Error("missing time part");
    return value;
  };
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    minute: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

function checkInput(input: PrepInput): Intl.DateTimeFormat {
  const { interview, busy, workingHours: wh, now } = input;
  if (!validDate(interview.start) || !validDate(interview.end) || !validDate(now)) {
    throw new Error("invalid date");
  }
  if (interview.end.getTime() <= interview.start.getTime()) {
    throw new Error("interview must end after it starts");
  }
  if (busy.some((b) => !validDate(b.start) || !validDate(b.end))) throw new Error("invalid date");
  if (
    !Number.isInteger(wh.start) ||
    !Number.isInteger(wh.end) ||
    wh.start < 0 ||
    wh.end > 1440 ||
    wh.start >= wh.end
  ) {
    throw new Error("bad working hours");
  }
  const buffer = input.bufferMinutes ?? 0;
  if (!Number.isInteger(buffer) || buffer < 0 || buffer > MAX_PREP_BUFFER_MINUTES) {
    throw new Error("bad buffer");
  }
  // An unknown zone throws a RangeError here: the caller's bug, never a silent UTC plan.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: input.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

// CAL-003: the default prep plan for one interview. The same input always gives the same plan.
export function planPrepBlocks(input: PrepInput): PrepPlan {
  const format = checkInput(input);
  const { interview, busy, workingHours: wh, now } = input;
  const startMs = interview.start.getTime();
  // Busy time widened by the buffer on both sides, so a prep block keeps that gap from it.
  const pad = (input.bufferMinutes ?? 0) * MINUTE;
  const taken: PrepInterval[] = [interview, ...busy].map((b) => ({
    start: new Date(b.start.getTime() - pad),
    end: new Date(b.end.getTime() + pad),
  }));

  // The grid is on UTC milliseconds; it is also the local quarter-hour grid because every time
  // zone's offset is a multiple of 15 minutes (+05:30, +05:45, +12:45 included).
  // Candidate starts: on the grid, not before now or the 3-day window, and ending at least the
  // warm-up's lead before the interview.
  const grid = GRID_MINUTES * MINUTE;
  const from = Math.max(now.getTime(), startMs - PREP_DAYS * 1440 * MINUTE);
  const lastStart = startMs - (WARM_UP_LEAD_MINUTES + PREP_MINUTES) * MINUTE;
  const firstSlot = Math.ceil(from / grid) * grid;
  const blockAt = (t: number) => ({ start: new Date(t), end: new Date(t + PREP_MINUTES * MINUTE) });
  // Whether a block starting at `t` lies inside working hours, on one local day.
  const inHours = (t: number) => {
    const block = blockAt(t);
    const first = localTime(format, block.start);
    // The block's last minute, so a block ending exactly at working hours' end fits.
    const last = localTime(format, new Date(block.end.getTime() - MINUTE));
    // first <= last: when clocks fall back inside a block, its local time runs backwards, and a
    // block starting outside working hours could otherwise look inside them.
    return (
      first.day === last.day &&
      first.minute <= last.minute &&
      first.minute >= wh.start &&
      last.minute < wh.end
    );
  };
  const byDay = new Map<string, PrepInterval[]>();
  // Whether busy time (with its buffer) refused any block inside working hours: tells "busy" from
  // "no time left". Working hours with nothing busy that still fit too few blocks is no time left.
  let anyBusyInHours = false;
  for (let t = firstSlot; t <= lastStart; t += grid) {
    if (!inHours(t)) continue;
    const block = blockAt(t);
    if (taken.some((b) => overlaps(block, b))) {
      anyBusyInHours = true;
      continue;
    }
    const day = localTime(format, block.start).day;
    const list = byDay.get(day) ?? [];
    list.push(block);
    byDay.set(day, list);
  }

  // Days nearest the interview first (Map keeps insertion order, oldest first). One block per
  // day, then a second pass fills a day twice if days ran out.
  const days = [...byDay.values()].reverse();
  const blocks: PrepInterval[] = [];
  for (let pass = 0; pass < 2 && blocks.length < PREP_BLOCKS; pass++) {
    for (const candidates of days) {
      if (blocks.length >= PREP_BLOCKS) break;
      const pick = candidates.find((c) => !blocks.some((b) => overlaps(c, b)));
      if (pick && (pass === 1 || !blocks.some((b) => candidates.includes(b)))) blocks.push(pick);
    }
  }
  blocks.sort((a, b) => a.start.getTime() - b.start.getTime());

  // Why each block starts when it does: what stopped the quarter hour just before it (NS-412).
  const reasonFor = (block: PrepInterval): PrepBlockReason => {
    const t = block.start.getTime();
    // Working hours starting is the more useful reason, even on the first quarter hour from now.
    if (!inHours(t - grid)) return "start_of_hours";
    if (t === firstSlot) return from === now.getTime() ? "after_now" : "first_free";
    const before = blockAt(t - grid);
    if (taken.some((b) => overlaps(before, b))) return "after_busy";
    if (blocks.some((b) => b !== block && overlaps(before, b))) return "after_other_block";
    return "first_free";
  };

  // The warm-up: working hours don't apply, but it must be free and still ahead.
  const warm = {
    start: new Date(startMs - WARM_UP_LEAD_MINUTES * MINUTE),
    end: new Date(startMs - (WARM_UP_LEAD_MINUTES - WARM_UP_MINUTES) * MINUTE),
  };
  const warmPassed = warm.start.getTime() < now.getTime();
  const warmBusy = busy.some((b) => overlaps(warm, b));
  const warmOk = !warmPassed && !warmBusy;
  const missingPrep = PREP_BLOCKS - blocks.length;

  return {
    blocks,
    blockReasons: blocks.map(reasonFor),
    warmUp: warmOk ? warm : null,
    missingPrep,
    missingReason: missingPrep === 0 ? null : anyBusyInHours ? "no_free_time" : "no_time_left",
    warmUpMissing: !warmOk,
    warmUpMissingReason: warmOk ? null : warmPassed ? "passed" : "busy",
  };
}

export type Reminder = { kind: "day_before" | "hour_before"; at: Date };

// CAL-004: the day-before (24 hours) and hour-before reminders. A time already past is dropped.
export function reminderTimes(interviewStart: Date, now: Date): Reminder[] {
  if (!validDate(interviewStart) || !validDate(now)) throw new Error("invalid date");
  const start = interviewStart.getTime();
  const all: Reminder[] = [
    { kind: "day_before", at: new Date(start - 1440 * MINUTE) },
    { kind: "hour_before", at: new Date(start - 60 * MINUTE) },
  ];
  return all.filter((r) => r.at.getTime() >= now.getTime());
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// The UTC instant of local midnight starting `date` (YYYY-MM-DD) in `timeZone`. Two passes over
// the zone's offset, so a daylight-saving change that day still lands on its midnight. Where a
// zone skips midnight itself (Santiago, Havana), the passes land on the evening before; it then
// steps forward to the first quarter hour whose local date is `date` (every offset is a multiple
// of 15 minutes), so the day is never cut short at either end.
function zonedMidnight(date: string, timeZone: string): Date {
  const m = DATE.exec(date);
  if (!m) throw new Error("invalid date");
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // A date like 2026-02-30 rolls over in Date.UTC: refuse it rather than plan around another day.
  if (new Date(guess).toISOString().slice(0, 10) !== date) throw new Error("invalid date");
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  // How far the zone's wall clock is ahead of UTC at `at`, in milliseconds.
  const offset = (at: number) => {
    const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
    const wall = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    return wall - Math.floor(at / MINUTE) * MINUTE;
  };
  const localDay = (at: number) => {
    const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const first = guess - offset(guess);
  let at = guess - offset(first);
  // A skipped midnight is at most a few hours long: 16 quarter hours bounds the walk.
  for (let i = 0; i < 16 && localDay(at) < date; i++) at += 15 * MINUTE;
  return new Date(at);
}

// An all-day calendar event (a day off) as busy time in Paul's zone (NS-359): local midnight of
// its first day to local midnight of its end date, which Google gives as the day after the last.
export function allDayBusy(startDate: string, endDate: string, timeZone: string): PrepInterval {
  const start = zonedMidnight(startDate, timeZone);
  const end = zonedMidnight(endDate, timeZone);
  if (end.getTime() <= start.getTime())
    throw new Error("an all-day event must end after it starts");
  return { start, end };
}
