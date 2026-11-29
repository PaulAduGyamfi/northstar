import { describe, expect, it } from "vitest";
import { meaningOf, STATUS_EMPTY, shortTime, statusView } from "./health";
import type { HealthView } from "./system";

// The Status page's top card (NS-302). Synthetic parts only.

type Kind = HealthView["subsystems"][number]["kind"];
type Health = HealthView["subsystems"][number]["health"];
const part = (
  subsystem: string,
  kind: Kind,
  health: Health,
  reason = "Server reason",
  retryAt: string | null = null,
) => ({ subsystem, kind, health, reason, retryAt });

describe("statusView", () => {
  it("lists what needs a look first, in the user's words, and folds the working parts", () => {
    const view = statusView(
      {
        overall: "degraded",
        subsystems: [
          part("auto_apply", "switch", "down", "Switched off by you: testing."),
          part("ats:greenhouse", "dependency", "degraded", "Recovering", "2026-11-28T15:05:00Z"),
          part("worker:pipeline", "worker", "healthy"),
        ],
      },
      () => "3:05 PM",
    );
    expect(view).toEqual({
      summary: "One thing needs a look. One thing is paused. Everything else keeps working.",
      problems: [
        {
          key: "switch:auto_apply",
          health: "down",
          label: "Paused",
          meaning: "Sending applications is paused. You can resume it below.",
          detail: "Switched off by you: testing.",
          link: null,
        },
        {
          key: "dependency:ats:greenhouse",
          health: "degraded",
          label: "Having trouble",
          meaning:
            "Greenhouse application pages: having trouble right now. Northstar keeps trying on its own.",
          detail: "Recovering. Next try at 3:05 PM.",
          link: null,
        },
      ],
      working: ["Background work"],
    });
  });

  it("tells a job board Northstar stopped checking from one it still retries, and never shows the reason", () => {
    const [stopped, retrying] = statusView(
      {
        overall: "degraded",
        subsystems: [
          part(
            "board:greenhouse:4",
            "board",
            "degraded",
            "Stopped checking this company's job board after 5 tries that didn't work. Open Companies to watch to try again",
          ),
          part(
            "board:lever:7",
            "board",
            "degraded",
            "Checking this company's job board less often after 2 tries that didn't work",
          ),
        ],
      },
      String,
    ).problems;
    expect([stopped, retrying]).toEqual([
      {
        key: "board:board:greenhouse:4",
        health: "degraded",
        label: "Stopped",
        meaning:
          "Northstar stopped checking a job board on Greenhouse after several tries that didn't work. Choose Try again for it on Companies to watch.",
        detail: null,
        link: { href: "/settings/companies", text: "Go to Companies to watch" },
      },
      {
        key: "board:board:lever:7",
        health: "degraded",
        label: "Having trouble",
        meaning:
          "A job board on Lever: the last checks didn't work. Northstar keeps trying, less often for now.",
        detail: null,
        link: null,
      },
    ]);
  });

  it("names each working part once, counting boards on one site", () => {
    const view = statusView(
      {
        overall: "healthy",
        subsystems: [
          part("board:greenhouse:1", "board", "healthy"),
          part("board:greenhouse:2", "board", "healthy"),
          part("push", "switch", "healthy"),
          part("push", "dependency", "healthy"),
        ],
      },
      String,
    );
    expect([view.summary, view.working]).toEqual([
      "Everything is working.",
      ["2 job boards on Greenhouse", "Notifications"],
    ]);
  });

  it("says nothing has run yet when there are no parts", () => {
    const empty = statusView({ overall: "healthy", subsystems: [] }, String);
    expect([empty.summary, empty.problems, empty.working]).toEqual([STATUS_EMPTY, [], []]);
  });
});

describe("meaningOf", () => {
  it("leads with the part's name for an outside service, whatever its name looks like", () => {
    const down = (subsystem: string) =>
      meaningOf({ subsystem, kind: "dependency", health: "down", reason: "" });
    expect(["source:greenhouse", "push", "openai"].map(down)).toEqual([
      "New jobs from Greenhouse: no answer right now. Northstar keeps trying on its own.",
      "Notifications: no answer right now. Northstar keeps trying on its own.",
      "Spotting duplicate jobs: no answer right now. Northstar keeps trying on its own.",
    ]);
  });

  it("never shows a part's code, even one it doesn't know", () => {
    const meaning = meaningOf({
      subsystem: "worker:new_pool",
      kind: "worker",
      health: "down",
      reason: "",
    });
    expect([meaning, /[:_]|worker/i.test(meaning)]).toEqual([
      "A part of Northstar isn't running. It starts with Northstar.",
      false,
    ]);
  });
});

describe("shortTime", () => {
  it("never shows Invalid Date for a time it can't read", () => {
    expect(shortTime("not a time")).toBe("a time Northstar couldn't read");
  });
});
