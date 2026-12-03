import { describe, expect, it } from "vitest";
import { calendarDay } from "./day-words";

describe("calendarDay", () => {
  it("says a stored date or time as its day in words", () => {
    expect([calendarDay("2026-11-23"), calendarDay("2027-01-04T18:30:00.000Z")]).toEqual([
      "Nov 23, 2026",
      "Jan 4, 2027",
    ]);
  });

  it("gives back a value that isn't a date as it is", () => {
    expect(calendarDay("soon")).toBe("soon");
  });
});
