import { describe, expect, it } from "vitest";
import { cardTitle, dayLabel, type FeedItem, feedDays, whenWords } from "./feed-cards";

// The feed and timelines as friendly cards (NS-328 slice 2). Fixed times in a fixed zone.

const ZONE = "America/New_York";
// Wednesday, Dec 2, 2026, 3 PM in New York.
const NOW = new Date("2026-12-02T20:00:00Z");

const item = (occurredAt: string, type: string, line: string): FeedItem => ({
  position: occurredAt,
  occurredAt,
  type,
  line,
});

describe("dayLabel", () => {
  it("says Today, Yesterday, a weekday this week, then a date, in the reader's zone", () => {
    expect(
      [
        "2026-12-02T14:00:00Z",
        "2026-12-02T04:00:00Z", // 11 PM on Dec 1 in New York
        "2026-11-29T15:00:00Z",
        "2026-11-20T15:00:00Z",
        "2025-11-20T15:00:00Z",
      ].map((iso) => dayLabel(iso, NOW, ZONE)),
    ).toEqual(["Today", "Yesterday", "Sunday", "Nov 20", "Nov 20, 2025"]);
  });
});

describe("whenWords", () => {
  it("says how long ago today, and the clock time on another day", () => {
    expect(
      [
        "2026-12-02T19:59:40Z",
        "2026-12-02T19:59:00Z",
        "2026-12-02T19:35:00Z",
        "2026-12-02T18:00:00Z",
        "2026-12-01T20:05:00Z",
      ].map((iso) => whenWords(iso, NOW, ZONE)),
    ).toEqual(["just now", "1 minute ago", "25 minutes ago", "2 hours ago", "at 3:05 PM"]);
  });
});

describe("cardTitle", () => {
  it("keeps a single line, sums up a known kind, and counts the rest of an unknown kind", () => {
    const sorted = [1, 2, 3].map((n) => item(`2026-12-02T1${n}:00:00Z`, "mail.classified", "x"));
    const other = [1, 2].map((n) =>
      item(`2026-12-02T1${n}:00:00Z`, "story.approved", "You approved a story"),
    );
    expect([cardTitle(sorted.slice(0, 1)), cardTitle(sorted), cardTitle(other)]).toEqual([
      "x",
      "Northstar sorted 3 emails",
      "You approved a story, and 1 more like it",
    ]);
  });
});

describe("feedDays", () => {
  it("groups by day and folds neighbors of the same kind into one card, in the order given", () => {
    const days = feedDays(
      [
        item("2026-12-02T19:00:00Z", "job.ingested", "Saved a job"),
        item("2026-12-02T18:00:00Z", "job.ingested", "Saved a job"),
        item("2026-12-02T17:00:00Z", "approval.decided", "You approved an application"),
        item("2026-12-02T16:00:00Z", "job.ingested", "Saved a job"),
        item("2026-12-01T16:00:00Z", "job.ingested", "Saved a job"),
      ],
      NOW,
      ZONE,
    );
    expect(days.map((d) => [d.label, d.cards.map((c) => [c.title, c.items.length])])).toEqual([
      [
        "Today",
        [
          ["Northstar saved 2 new jobs", 2],
          ["You approved an application", 1],
          ["Saved a job", 1],
        ],
      ],
      ["Yesterday", [["Saved a job", 1]]],
    ]);
  });

  it("gives nothing for nothing", () => {
    expect(feedDays([], NOW, ZONE)).toEqual([]);
  });
});
