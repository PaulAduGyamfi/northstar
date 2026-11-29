import { describe, expect, it } from "vitest";
import { meaningOf, STATUS_EMPTY, shortTime, statusView } from "./health";
import type { HealthView } from "./system";

// The Status page's top card (NS-302). Synthetic parts only.

const part = (
  subsystem: string,
  kind: HealthView["subsystems"][number]["kind"],
  health: HealthView["subsystems"][number]["health"],
  retryAt: string | null = null,
) => ({ subsystem, kind, health, reason: "Server reason", retryAt });

describe("statusView", () => {
  it("lists what needs a look first, in the user's words, and folds the working parts", () => {
    const view = statusView(
      {
        overall: "degraded",
        subsystems: [
          part("auto_apply", "switch", "down"),
          part("ats:greenhouse", "dependency", "degraded", "2026-11-28T15:05:00Z"),
          part("worker:pipeline", "worker", "healthy"),
        ],
      },
      () => "3:05 PM",
    );
    expect(view).toEqual({
      summary: "2 things need a look. Everything else keeps working.",
      problems: [
        {
          key: "auto_apply",
          health: "down",
          label: "Paused",
          meaning: "Sending applications is paused. Resume it below when you're ready.",
          detail: "Server reason.",
        },
        {
          key: "ats:greenhouse",
          health: "degraded",
          label: "Having trouble",
          meaning:
            "Trouble reaching Greenhouse application pages. Northstar keeps trying on its own.",
          detail: "Server reason. Next try at 3:05 PM.",
        },
      ],
      working: ["Background work"],
    });
  });
  it("says everything works, or that nothing has run yet", () => {
    const working = statusView(
      { overall: "healthy", subsystems: [part("push", "switch", "healthy")] },
      String,
    );
    const empty = statusView({ overall: "healthy", subsystems: [] }, String);
    expect([working.summary, working.problems, empty.summary, empty.working]).toEqual([
      "Everything is working.",
      [],
      STATUS_EMPTY,
      [],
    ]);
  });
  it("never shows a part's code, even one it doesn't know", () => {
    expect(meaningOf({ subsystem: "board:greenhouse:42", kind: "board", health: "down" })).toBe(
      "No answer from a job board on Greenhouse. Northstar keeps trying on its own.",
    );
    const meaning = meaningOf({ subsystem: "worker:new_pool", kind: "worker", health: "down" });
    expect([meaning, /[:_]|worker/i.test(meaning)]).toEqual([
      "A part of Northstar isn't running, so it waits until Northstar is started again.",
      false,
    ]);
  });
});

describe("shortTime", () => {
  it("never shows Invalid Date for a time it can't read", () => {
    expect(shortTime("not a time")).toBe("a time Northstar couldn't read");
  });
});
