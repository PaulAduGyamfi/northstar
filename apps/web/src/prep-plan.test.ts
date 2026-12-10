import { describe, expect, it } from "vitest";
import {
  hasPlanPreview,
  NO_FREE_TIME_LINE,
  NO_TIME_LEFT_LINE,
  PrepPlanBody,
  prepPlanLines,
  RESCHEDULED_LINE,
  WARM_UP_BUSY_LINE,
  WARM_UP_PASSED_LINE,
} from "./prep-plan";

// A prep plan's lines in the Queue (NS-241 slice 6). Invented times only.

const PLAN: PrepPlanBody = {
  interview: { start: "2026-12-01T15:00:00.000Z", end: "2026-12-01T16:00:00.000Z" },
  // Stored out of order on purpose: the lines put them in time order.
  blocks: [
    { kind: "warm_up", start: "2026-12-01T14:00:00.000Z", end: "2026-12-01T14:15:00.000Z" },
    { kind: "prep", start: "2026-11-30T14:00:00.000Z", end: "2026-11-30T14:45:00.000Z" },
  ],
  rescheduled: false,
};

describe("prepPlanLines", () => {
  it("gives the interview, then each block in time order, in the given zone, with AM and PM as the rest of the app says times (#794)", () => {
    expect(prepPlanLines(PLAN, "America/New_York")).toEqual([
      "Interview: Tue, Dec 1, 10:00 AM",
      "Prep: Mon, Nov 30, 9:00 AM to 9:45 AM",
      "Warm-up: Tue, Dec 1, 9:00 AM to 9:15 AM",
    ]);
  });

  it("says when no block fit", () => {
    expect(prepPlanLines({ ...PLAN, blocks: [] }, "UTC")).toEqual([
      "Interview: Tue, Dec 1, 3:00 PM",
      "No prep blocks fit before this interview.",
    ]);
  });

  it("says why each prep block landed where it did, and leaves the warm-up's fixed place unsaid (NS-412)", () => {
    const blocks = [
      {
        kind: "prep" as const,
        start: "2026-11-29T14:00:00.000Z",
        end: "2026-11-29T14:45:00.000Z",
        reason: "start_of_hours" as const,
      },
      {
        kind: "prep" as const,
        start: "2026-11-30T15:30:00.000Z",
        end: "2026-11-30T16:15:00.000Z",
        reason: "after_busy" as const,
      },
      {
        kind: "warm_up" as const,
        start: "2026-12-01T14:00:00.000Z",
        end: "2026-12-01T14:15:00.000Z",
        reason: null,
      },
    ];
    expect(prepPlanLines({ ...PLAN, blocks }, "America/New_York")).toEqual([
      "Interview: Tue, Dec 1, 10:00 AM",
      "Prep: Sun, Nov 29, 9:00 AM to 9:45 AM, when your working hours start that day",
      "Prep: Mon, Nov 30, 10:30 AM to 11:15 AM, your first free time after something on your calendar, with a gap",
      "Warm-up: Tue, Dec 1, 9:00 AM to 9:15 AM",
    ]);
  });

  it("says why prep or the warm-up is missing, when the plan knows (NS-412)", () => {
    const lines = (
      missingReason: "no_time_left" | "no_free_time",
      warmUpMissingReason: "passed" | "busy",
    ) => prepPlanLines({ ...PLAN, blocks: [], missingReason, warmUpMissingReason }, "UTC").slice(2);
    expect([lines("no_time_left", "passed"), lines("no_free_time", "busy")]).toEqual([
      [NO_TIME_LEFT_LINE, WARM_UP_PASSED_LINE],
      [NO_FREE_TIME_LINE, WARM_UP_BUSY_LINE],
    ]);
  });

  it("ends with the rescheduled warning when the interview moved", () => {
    expect(prepPlanLines({ ...PLAN, rescheduled: true }, "UTC").at(-1)).toBe(RESCHEDULED_LINE);
  });
});

describe("PrepPlanBody", () => {
  it("refuses a time that isn't ISO, so the page says it couldn't be read", () => {
    const bad = { ...PLAN, interview: { start: "next Tuesday", end: PLAN.interview.end } };
    expect([PrepPlanBody.safeParse(PLAN).success, PrepPlanBody.safeParse(bad).success]).toEqual([
      true,
      false,
    ]);
  });
});

describe("hasPlanPreview", () => {
  it("gives the plan view to a prep plan's request only", () => {
    expect(
      (["prep_plan", "email_reply", "application_package", "answer"] as const).map(hasPlanPreview),
    ).toEqual([true, false, false, false]);
  });
});
