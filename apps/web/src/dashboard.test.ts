import { describe, expect, it } from "vitest";
import { dayChip, kindIcon } from "./dashboard";

// The finished Today's pictures (NS-340, issue 661): plain helpers, each tested on its own. A
// working row's bar is NS-337's, tested in progress.test.ts and progress-bar.test.tsx.

describe("an activity line's picture", () => {
  it("follows the kind of thing that happened", () => {
    expect([
      kindIcon("approval.decided"),
      kindIcon("application.status_changed"),
      kindIcon("mail.classified"),
      kindIcon("dead_letter.recorded"),
      kindIcon("something.new"),
    ]).toEqual(["check", "send", "inbox", "alert", "sparkle"]);
  });

  it("uses the gathered card's own picture for a job or settings", () => {
    expect([kindIcon("approval.decided", "job"), kindIcon("x", "settings")]).toEqual([
      "briefcase",
      "gear",
    ]);
  });
});

describe("a day chip", () => {
  it("gives the day of the month and the short weekday in the given zone", () => {
    expect(dayChip("2026-12-06T15:00:00Z", "UTC")).toEqual({ day: "6", weekday: "Sun" });
  });
});
