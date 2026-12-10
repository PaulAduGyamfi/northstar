import { describe, expect, it } from "vitest";
import { agoWords, everyWords, type Loops, loopRows } from "./loops";

const loop = (
  key: string,
  lastPass: { outcome: string; minutesAgo: number } | null,
  setting: { key: string; on: boolean } | null = null,
  everyMinutes = 1,
): Loops["loops"][number] => ({ key, everyMinutes, setting, lastPass });

describe("everyWords", () => {
  it("says how often a loop runs in minutes or hours", () => {
    expect([everyWords(1), everyWords(10), everyWords(60), everyWords(120)]).toEqual([
      "Every minute",
      "Every 10 minutes",
      "Every hour",
      "Every 2 hours",
    ]);
  });
});

describe("agoWords", () => {
  it("says how long ago in words, never a clock time", () => {
    expect([0, 1, 5, 60, 180, 1440, 4000].map(agoWords)).toEqual([
      "just now",
      "a minute ago",
      "5 minutes ago",
      "an hour ago",
      "3 hours ago",
      "a day ago",
      "2 days ago",
    ]);
  });
});

describe("loopRows", () => {
  it("says Never yet for a loop that hasn't run", () => {
    const [row] = loopRows({ loops: [loop("stale_sweep", null, null, 5)] });
    expect(row).toEqual({
      key: "stale_sweep",
      name: "Clearing sends that got stuck",
      label: "Never yet",
      health: "off",
      lines: ["Every 5 minutes", "It hasn't run yet."],
    });
  });

  it("says a loop is running, off or having trouble from its last pass", () => {
    const rows = loopRows({
      loops: [
        loop("board_poll", { outcome: "ran", minutesAgo: 2 }, { key: "board_poll", on: true }),
        loop("job_pipeline", { outcome: "off", minutesAgo: 4 }, { key: "job_pipeline", on: false }),
        loop("notify", { outcome: "failed", minutesAgo: 1 }),
      ],
    });
    expect(rows.map((r) => [r.label, r.lines[1]])).toEqual([
      ["Running", "Last ran 2 minutes ago."],
      ["Off", "Off or not set up yet. It last checked 4 minutes ago."],
      ["Having trouble", "Its last try didn't work, a minute ago. It will try again."],
    ]);
  });

  it("says what turns on a loop the worker left unstarted, not when it last checked", () => {
    const rows = loopRows({
      loops: [
        loop("prep_plan", { outcome: "off", minutesAgo: 9 }, null),
        loop("google_inbox", { outcome: "off", minutesAgo: 9 }, null),
        loop("notify", { outcome: "off", minutesAgo: 9 }, null),
      ],
    });
    expect(rows.map((r) => [r.label, r.lines[1]])).toEqual([
      [
        "Off",
        "It stays off until you turn on interview prep planning in Northstar's settings file.",
      ],
      ["Off", "It starts once you connect Gmail in Settings, Gmail and Calendar."],
      [
        "Off",
        'It starts once notifications are set up. "Turn on notifications" in the setup guide shows how.',
      ],
    ]);
  });

  it("reads a loop as off when Paul turned its setting off since its last pass", () => {
    const [row] = loopRows({
      loops: [
        loop("board_poll", { outcome: "ran", minutesAgo: 1 }, { key: "board_poll", on: false }),
      ],
    });
    expect(row?.label).toBe("Off");
  });

  it("reads a loop Paul turned off as off even when its last pass failed", async () => {
    const [row] = loopRows({
      loops: [
        loop("board_poll", { outcome: "failed", minutesAgo: 1 }, { key: "board_poll", on: false }),
      ],
    });
    expect(row?.label).toBe("Off");
  });

  it("leaves out a loop or an outcome it has no words for, never showing a code", () => {
    const rows = loopRows({
      loops: [
        loop("retired_loop", { outcome: "ran", minutesAgo: 1 }),
        loop("notify", { outcome: "exploded", minutesAgo: 1 }),
      ],
    });
    expect(rows).toEqual([]);
  });
});
