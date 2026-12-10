import { describe, expect, it } from "vitest";
import { allDayBusy, type PrepInterval, planPrepBlocks, reminderTimes } from "./interview-prep.js";

const at = (iso: string) => new Date(iso);
const span = (start: string, end: string): PrepInterval => ({ start: at(start), end: at(end) });
const iso = (i: PrepInterval | null) => (i ? [i.start.toISOString(), i.end.toISOString()] : null);

// Thursday 15 January 2026, 15:00 in Toronto (EST, UTC-5), working hours 09:00-17:00.
const base = {
  interview: span("2026-01-15T20:00:00Z", "2026-01-15T21:00:00Z"),
  busy: [] as PrepInterval[],
  workingHours: { start: 9 * 60, end: 17 * 60 },
  timeZone: "America/Toronto",
  now: at("2026-01-10T00:00:00Z"),
};

describe("planPrepBlocks", () => {
  it("places one block on each of the two nearest days at the start of working hours", () => {
    const plan = planPrepBlocks(base);
    expect(plan.blocks.map(iso)).toEqual([
      ["2026-01-14T14:00:00.000Z", "2026-01-14T14:45:00.000Z"],
      ["2026-01-15T14:00:00.000Z", "2026-01-15T14:45:00.000Z"],
    ]);
    expect(iso(plan.warmUp)).toEqual(["2026-01-15T19:00:00.000Z", "2026-01-15T19:15:00.000Z"]);
    expect(plan.missingPrep).toBe(0);
    expect(plan.warmUpMissing).toBe(false);
  });

  it("moves a block to the first free quarter hour after a busy morning", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-15T14:00:00Z", "2026-01-15T15:10:00Z")],
    });
    expect(iso(plan.blocks[1] ?? null)).toEqual([
      "2026-01-15T15:15:00.000Z",
      "2026-01-15T16:00:00.000Z",
    ]);
  });

  it("moves a block to an earlier day when a whole day is busy", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-14T00:00:00Z", "2026-01-15T00:00:00Z")],
    });
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-01-13T14:00:00.000Z",
      "2026-01-15T14:00:00.000Z",
    ]);
  });

  it("puts both blocks on the same day when it is the only free one, without overlap", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-12T00:00:00Z", "2026-01-15T05:00:00Z")],
    });
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-01-15T14:00:00.000Z",
      "2026-01-15T14:45:00.000Z",
    ]);
  });

  it("reports every block as missing when every day is busy, and never shortens one", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-12T00:00:00Z", "2026-01-15T19:00:00Z")],
    });
    expect(plan.blocks).toEqual([]);
    expect(plan.missingPrep).toBe(2);
    // A busy time that ends as the warm-up starts doesn't block it.
    expect(plan.warmUpMissing).toBe(false);
  });

  it("follows the time zone's summer offset", () => {
    // Wednesday 15 July 2026, 15:00 in Toronto (EDT, UTC-4): 09:00 local is 13:00 UTC.
    const plan = planPrepBlocks({
      ...base,
      interview: span("2026-07-15T19:00:00Z", "2026-07-15T20:00:00Z"),
      now: at("2026-07-01T00:00:00Z"),
    });
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-07-14T13:00:00.000Z",
      "2026-07-15T13:00:00.000Z",
    ]);
  });

  it("moves working hours with the clock across a daylight-saving change", () => {
    // Clocks went forward on Sunday 8 March 2026; the interview is Monday 9 March, 15:00 EDT.
    const plan = planPrepBlocks({
      ...base,
      interview: span("2026-03-09T19:00:00Z", "2026-03-09T20:00:00Z"),
      busy: [span("2026-03-09T00:00:00Z", "2026-03-09T18:00:00Z")],
      now: at("2026-03-01T00:00:00Z"),
    });
    // 09:00 EST on Saturday is 14:00 UTC; 09:00 EDT on Sunday is 13:00 UTC.
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-03-07T14:00:00.000Z",
      "2026-03-08T13:00:00.000Z",
    ]);
  });

  it("drops the warm-up when its time is busy", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-15T19:10:00Z", "2026-01-15T19:30:00Z")],
    });
    expect(plan.warmUp).toBeNull();
    expect(plan.warmUpMissing).toBe(true);
  });

  it("never plans a block that overlaps the interview or ends inside its last hour", () => {
    // Working hours reach past the interview's start.
    const plan = planPrepBlocks({
      ...base,
      workingHours: { start: 14 * 60, end: 18 * 60 },
      now: at("2026-01-15T19:00:00Z"),
    });
    expect(plan.blocks).toEqual([]);
    expect(plan.missingPrep).toBe(2);
  });

  it("plans nothing before now, so a late plan gets only the blocks still ahead", () => {
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T18:00:00Z") });
    expect(plan.blocks.map(iso)).toEqual([
      ["2026-01-15T18:00:00.000Z", "2026-01-15T18:45:00.000Z"],
    ]);
    expect(plan.missingPrep).toBe(1);
  });

  it("keeps a block that ends exactly an hour before the interview", () => {
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T18:15:00Z") });
    expect(plan.blocks.map(iso)).toEqual([
      ["2026-01-15T18:15:00.000Z", "2026-01-15T19:00:00.000Z"],
    ]);
  });

  it("accepts a block ending at midnight but never one that crosses it", () => {
    // Working hours 23:00-24:00 in Toronto: 04:00-05:00 UTC the next day.
    const plan = planPrepBlocks({
      ...base,
      workingHours: { start: 23 * 60, end: 1440 },
      busy: [span("2026-01-14T04:00:00Z", "2026-01-14T04:15:00Z")],
    });
    // 13 January's evening: 04:15 UTC would end at 05:00 (midnight), so it fits; on the 14th
    // the 04:00 slot is free.
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-01-14T04:15:00.000Z",
      "2026-01-15T04:00:00.000Z",
    ]);
  });

  it("refuses a busy time with an invalid date", () => {
    expect(() =>
      planPrepBlocks({
        ...base,
        busy: [{ start: new Date("nope"), end: at("2026-01-15T00:00:00Z") }],
      }),
    ).toThrow("invalid date");
  });

  it("drops a warm-up whose time has passed", () => {
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T19:05:00Z") });
    expect(plan.warmUpMissing).toBe(true);
    expect(plan.missingPrep).toBe(2);
  });

  it("refuses an unknown time zone", () => {
    expect(() => planPrepBlocks({ ...base, timeZone: "Mars/Olympus_Mons" })).toThrow(RangeError);
  });

  it("refuses working hours that don't make a range", () => {
    expect(() => planPrepBlocks({ ...base, workingHours: { start: 600, end: 600 } })).toThrow(
      "bad working hours",
    );
    expect(() => planPrepBlocks({ ...base, workingHours: { start: 0, end: 1500 } })).toThrow(
      "bad working hours",
    );
  });

  it("refuses an interview that ends before it starts", () => {
    expect(() =>
      planPrepBlocks({ ...base, interview: span("2026-01-15T20:00:00Z", "2026-01-15T19:00:00Z") }),
    ).toThrow("interview must end after it starts");
  });
});

describe("why each prep block landed where it did (NS-412)", () => {
  it("says each block starts at the start of working hours on its day", () => {
    const plan = planPrepBlocks(base);
    expect(plan.blockReasons).toEqual(["start_of_hours", "start_of_hours"]);
    expect([plan.missingReason, plan.warmUpMissingReason]).toEqual([null, null]);
  });

  it("says a block starts after something busy, buffer included", () => {
    const busy = [span("2026-01-15T14:00:00Z", "2026-01-15T15:10:00Z")];
    const plan = planPrepBlocks({ ...base, busy, bufferMinutes: 15 });
    expect([plan.blocks[1]?.start.toISOString(), plan.blockReasons]).toEqual([
      "2026-01-15T15:30:00.000Z",
      ["start_of_hours", "after_busy"],
    ]);
  });

  it("says the second block follows the other when both share the one free day", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-12T00:00:00Z", "2026-01-15T05:00:00Z")],
    });
    expect(plan.blockReasons).toEqual(["start_of_hours", "after_other_block"]);
  });

  it("says a block starts at the first quarter hour from now when planning began that day", () => {
    // Planned at 10:05 on the interview's day: the first quarter hour ahead is 10:15.
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T15:05:00Z") });
    expect([plan.blocks.map((b) => b.start.toISOString()), plan.blockReasons]).toEqual([
      ["2026-01-15T15:15:00.000Z", "2026-01-15T16:00:00.000Z"],
      ["after_now", "after_other_block"],
    ]);
  });

  it("finds room between back-to-back holds only where a block and its buffers fit", () => {
    // 09:00-10:00, 10:30-11:30 and 12:00-13:00 local: the 30-minute gaps are too short for 45
    // minutes with 15 on each side, so the block waits until 13:15 after the last hold.
    const busy = [
      span("2026-01-15T14:00:00Z", "2026-01-15T15:00:00Z"),
      span("2026-01-15T15:30:00Z", "2026-01-15T16:30:00Z"),
      span("2026-01-15T17:00:00Z", "2026-01-15T18:00:00Z"),
    ];
    const plan = planPrepBlocks({ ...base, busy, bufferMinutes: 15 });
    expect([plan.blocks[1] && iso(plan.blocks[1]), plan.blockReasons[1]]).toEqual([
      ["2026-01-15T18:15:00.000Z", "2026-01-15T19:00:00.000Z"],
      "after_busy",
    ]);
  });

  it("keeps working hours in local time when clocks fall back between now and the interview", () => {
    // Clocks go back on Sunday 1 November 2026 in Toronto. Planned Saturday at 10:00 EDT, the
    // interview Tuesday 3 November at 10:00 EST: 09:00 local is 13:00 UTC before the change and
    // 14:00 UTC after it.
    const plan = planPrepBlocks({
      ...base,
      interview: span("2026-11-03T15:00:00Z", "2026-11-03T16:00:00Z"),
      now: at("2026-10-31T14:00:00Z"),
    });
    expect([plan.blocks.map((b) => b.start.toISOString()), plan.blockReasons]).toEqual([
      ["2026-11-01T14:00:00.000Z", "2026-11-02T14:00:00.000Z"],
      ["start_of_hours", "start_of_hours"],
    ]);
  });

  it("says no working time was left when the interview is too soon for any block", () => {
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T19:30:00Z") });
    expect([plan.missingPrep, plan.missingReason, plan.warmUpMissingReason]).toEqual([
      2,
      "no_time_left",
      "passed",
    ]);
  });

  it("says no working time was left when one block fits and nothing is busy", () => {
    // Planned at 13:00 local for a 15:00 interview: one 45-minute block fits before the hour of
    // margin, and nothing on the calendar stopped the second.
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T18:00:00Z") });
    expect([plan.blocks.length, plan.missingPrep, plan.missingReason]).toEqual([
      1,
      1,
      "no_time_left",
    ]);
  });

  it("says working hours start rather than now when both are true of the first block", () => {
    // Planned at 08:50 local on the interview's day: 09:00 is the first quarter hour from now and
    // the start of working hours; the second reason is the more useful one.
    const plan = planPrepBlocks({ ...base, now: at("2026-01-15T13:50:00Z") });
    expect([plan.blocks[0]?.start.toISOString(), plan.blockReasons[0]]).toEqual([
      "2026-01-15T14:00:00.000Z",
      "start_of_hours",
    ]);
  });

  it("says the time was all busy when working time was left but none of it was free", () => {
    const plan = planPrepBlocks({
      ...base,
      busy: [span("2026-01-12T00:00:00Z", "2026-01-15T19:10:00Z")],
    });
    expect([plan.missingPrep, plan.missingReason, plan.warmUpMissingReason]).toEqual([
      2,
      "no_free_time",
      "busy",
    ]);
  });
});

describe("planPrepBlocks with a buffer (NS-359)", () => {
  it("keeps the buffer after busy time before a block starts", () => {
    const busy = [span("2026-01-15T14:00:00Z", "2026-01-15T15:10:00Z")];
    const plan = planPrepBlocks({ ...base, busy, bufferMinutes: 15 });
    // 15:10 plus 15 minutes is 15:25; the next quarter hour is 15:30.
    expect(iso(plan.blocks[1] ?? null)).toEqual([
      "2026-01-15T15:30:00.000Z",
      "2026-01-15T16:15:00.000Z",
    ]);
  });

  it("keeps the buffer before busy time after a block ends", () => {
    // A meeting at 09:50 local leaves 09:00-09:45 free, but not with 15 minutes to spare.
    const busy = [span("2026-01-15T14:50:00Z", "2026-01-15T15:30:00Z")];
    const tight = planPrepBlocks({ ...base, busy, bufferMinutes: 0 });
    const kept = planPrepBlocks({ ...base, busy, bufferMinutes: 15 });
    expect([tight.blocks[1]?.start.toISOString(), kept.blocks[1]?.start.toISOString()]).toEqual([
      "2026-01-15T14:00:00.000Z",
      "2026-01-15T15:45:00.000Z",
    ]);
  });

  it("plans as before with no buffer given", () => {
    const busy = [span("2026-01-15T14:00:00Z", "2026-01-15T15:10:00Z")];
    expect(planPrepBlocks({ ...base, busy })).toEqual(
      planPrepBlocks({ ...base, busy, bufferMinutes: 0 }),
    );
  });

  it("refuses a buffer that isn't a whole number from 0 to 120", () => {
    for (const bufferMinutes of [-1, 121, 1.5, Number.NaN]) {
      expect(() => planPrepBlocks({ ...base, bufferMinutes })).toThrow("bad buffer");
    }
  });
});

describe("allDayBusy (NS-359)", () => {
  it("covers a day off from local midnight to local midnight in the zone", () => {
    expect(iso(allDayBusy("2026-01-14", "2026-01-15", "America/Toronto"))).toEqual([
      "2026-01-14T05:00:00.000Z",
      "2026-01-15T05:00:00.000Z",
    ]);
  });

  it("lands on midnight across a daylight-saving change", () => {
    // Clocks spring forward on 8 March 2026 in Toronto: the day is 23 hours long.
    expect(iso(allDayBusy("2026-03-08", "2026-03-09", "America/Toronto"))).toEqual([
      "2026-03-08T05:00:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
  });

  it("starts the day where a zone's clocks skip midnight itself, never the evening before", () => {
    // Santiago springs forward at midnight on 6 September 2026: the day starts at 01:00 (UTC-3).
    expect(iso(allDayBusy("2026-09-05", "2026-09-06", "America/Santiago"))).toEqual([
      "2026-09-05T04:00:00.000Z",
      "2026-09-06T04:00:00.000Z",
    ]);
  });

  it("keeps a block off a day off once it is busy", () => {
    const busy = [allDayBusy("2026-01-14", "2026-01-15", "America/Toronto")];
    const plan = planPrepBlocks({ ...base, busy });
    expect(plan.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-01-13T14:00:00.000Z",
      "2026-01-15T14:00:00.000Z",
    ]);
  });

  it("refuses dates that aren't real days or that don't move forward", () => {
    expect(() => allDayBusy("2026-02-30", "2026-03-01", "UTC")).toThrow("invalid date");
    expect(() => allDayBusy("14/01/2026", "2026-01-15", "UTC")).toThrow("invalid date");
    expect(() => allDayBusy("2026-01-15", "2026-01-15", "UTC")).toThrow("end after it starts");
  });
});

describe("reminderTimes", () => {
  const start = at("2026-01-15T20:00:00Z");

  it("gives the day-before and hour-before reminders", () => {
    expect(reminderTimes(start, at("2026-01-10T00:00:00Z"))).toEqual([
      { kind: "day_before", at: at("2026-01-14T20:00:00Z") },
      { kind: "hour_before", at: at("2026-01-15T19:00:00Z") },
    ]);
  });

  it("drops a reminder whose time has already passed", () => {
    expect(reminderTimes(start, at("2026-01-15T08:00:00Z"))).toEqual([
      { kind: "hour_before", at: at("2026-01-15T19:00:00Z") },
    ]);
    expect(reminderTimes(start, at("2026-01-15T19:30:00Z"))).toEqual([]);
  });
});
