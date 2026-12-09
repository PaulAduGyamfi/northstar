import { describe, expect, it } from "vitest";
import { dayChip, funnelBars, initialOf, kindIcon } from "./dashboard";

// The finished Today's pictures (NS-340, issue 661): plain helpers, each tested on its own. A
// working row's bar is NS-337's, tested in progress.test.ts and progress-bar.test.tsx.

describe("a row's round picture", () => {
  it("takes the company's first letter from a card title", () => {
    expect([
      initialOf("Data Engineer at globex"),
      initialOf("Untitled job at Unknown company"),
    ]).toEqual(["G", "U"]);
  });

  it("falls back to a question mark when the title has no letter", () => {
    expect(initialOf("Engineer at ---")).toBe("?");
  });
});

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

describe("the funnel picture", () => {
  it("draws each stage against the largest, never thinner than a sliver", () => {
    expect(funnelBars([10, 5, 2, 0, 0])).toEqual([100, 50, 20, 6, 6]);
  });

  it("draws nothing when there is nothing yet", () => {
    expect(funnelBars([0, 0, 0])).toEqual([]);
  });
});

describe("a day chip", () => {
  it("gives the day of the month and the short weekday in the given zone", () => {
    expect(dayChip("2026-12-06T15:00:00Z", "UTC")).toEqual({ day: "6", weekday: "Sun" });
  });
});

describe("the funnel picture's labels", () => {
  it("names each stage and its count", async () => {
    const { funnelPicture } = await import("./today");
    expect(
      funnelPicture([
        { stage: "discovered", count: 10 },
        { stage: "applied", count: 4 },
        { stage: "responded", count: 2 },
        { stage: "interviewing", count: 1 },
        { stage: "offer", count: 0 },
      ]).map((b) => b.label),
    ).toEqual(["Found: 10", "Applied: 4", "Heard back: 2", "Interviewing: 1", "Offer: 0"]);
  });
});
