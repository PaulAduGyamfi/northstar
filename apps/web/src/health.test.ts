import { describe, expect, it } from "vitest";
import {
  HEADLESS_MEANING,
  labelOf,
  meaningOf,
  NO_BROWSER_MEANING,
  SETTING_UNREADABLE_MEANING,
  START_FAILED_MEANING,
  STATUS_EMPTY,
  shortTime,
  statusView,
  WAITING_ELSEWHERE,
} from "./health";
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
      needs: 1,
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

  it("tells a job board Northstar checks once a day from one it still retries, and never shows the reason", () => {
    const [stopped, retrying] = statusView(
      {
        overall: "degraded",
        subsystems: [
          part(
            "board:greenhouse:4",
            "board",
            "degraded",
            "Checking this company's job board only once a day or less after 5 tries that didn't work. Open Companies to watch to check it now",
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
        label: "Checked now and then",
        meaning:
          "Northstar checks a job board on Greenhouse only once a day or less because its checks didn't work. Choose Try again for it on Companies to watch to check it now.",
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

  it("leaves out a switch for a feature Northstar doesn't have while it is on (NS-312)", () => {
    const view = statusView(
      {
        overall: "healthy",
        subsystems: [
          part("inbox_auto_label", "switch", "healthy"),
          part("push", "switch", "healthy"),
        ],
      },
      () => "",
    );
    expect(view).toEqual({
      summary: "Everything is working.",
      needs: 0,
      problems: [],
      working: ["Notifications"],
    });
  });

  it("still shows such a switch while it is paused, so the health dot has an explanation", () => {
    const view = statusView(
      {
        overall: "degraded",
        subsystems: [part("outreach_send", "switch", "down", "Switched off by you: x.")],
      },
      () => "",
    );
    expect(view.problems.map((p) => [p.label, p.meaning])).toEqual([
      ["Paused", "Putting outreach notes in Gmail drafts is paused. You can resume it below."],
    ]);
  });

  it("never says everything is working while an item is stuck under Needs your attention", () => {
    const healthy = {
      overall: "healthy" as const,
      subsystems: [part("push", "switch", "healthy")],
    };
    expect([
      statusView(healthy, String, { stuck: 0 }).summary,
      statusView(healthy, String, { stuck: 1 }).summary,
      statusView(healthy, String, { stuck: 3 }).summary,
    ]).toEqual([
      "Everything is working.",
      "One item is stuck: see Needs your attention. Everything else keeps working.",
      "3 items are stuck: see Needs your attention. Everything else keeps working.",
    ]);
  });

  it("says something waits below, never that everything is working, above a Needs you line", () => {
    const healthy = {
      overall: "healthy" as const,
      subsystems: [part("push", "switch", "healthy")],
    };
    expect([
      statusView(healthy, String, { stuck: 0, elsewhere: 0 }).summary,
      statusView(healthy, String, { stuck: 0, elsewhere: 2 }).summary,
    ]).toEqual(["Everything is working.", WAITING_ELSEWHERE]);
  });

  it("never says everything is working when the stuck list can't be read", () => {
    const healthy = {
      overall: "healthy" as const,
      subsystems: [part("push", "switch", "healthy")],
    };
    expect(statusView(healthy, String, { stuck: null }).summary).toBe(
      "The list of stuck items can't be read right now. Everything else keeps working.",
    );
  });

  it("says Northstar hasn't started, never that everything works, when no loop has ever run", () => {
    const healthy = {
      overall: "healthy" as const,
      subsystems: [part("push", "switch", "healthy")],
    };
    expect([
      statusView(healthy, String, { neverStarted: true }).summary,
      statusView(healthy, String, { neverStarted: true, stuck: 1 }).summary,
    ]).toEqual([
      "Northstar hasn't started yet, so it isn't looking for jobs.",
      "Northstar hasn't started yet, so it isn't looking for jobs. One item is stuck: see Needs your attention.",
    ]);
  });

  it("names stuck items even before any part has run", () => {
    expect(statusView({ overall: "healthy", subsystems: [] }, String, { stuck: 2 }).summary).toBe(
      "2 items are stuck: see Needs your attention.",
    );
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

describe("labelOf", () => {
  it("calls an outside service that isn't answering Not answering, never Stopped, since Northstar keeps trying (NS-312)", () => {
    expect(labelOf(part("anthropic", "dependency", "down"))).toBe("Not answering");
    expect(labelOf(part("anthropic", "dependency", "degraded"))).toBe("Having trouble");
  });

  it("calls a background process that is down Not running, matching what it means", () => {
    expect(labelOf(part("worker:pipeline", "worker", "down"))).toBe("Not running");
  });

  it("calls a job board still being retried Having trouble, even when it is down", () => {
    expect(labelOf(part("board:greenhouse:w1", "board", "down", "Checking it less often"))).toBe(
      "Having trouble",
    );
  });
});

describe("shortTime", () => {
  it("never shows Invalid Date for a time it can't read", () => {
    expect(shortTime("not a time")).toBe("a time Northstar couldn't read");
  });
});

describe("the Gmail and Calendar sign-in (NS-360)", () => {
  const broken = part(
    "google:grant",
    "connection",
    "down",
    "Google stopped letting Northstar read your Gmail and Calendar. Connect them again in Settings",
  );

  it("says a broken sign-in needs reconnecting, what that means, and links to the page that fixes it", () => {
    const [row] = statusView({ overall: "degraded", subsystems: [broken] }, () => "").problems;
    expect([row?.label, row?.meaning, row?.link]).toEqual([
      "Needs reconnecting",
      "Google stopped letting Northstar read your Gmail and Calendar. New email and interviews wait until you connect them again.",
      { href: "/settings/google", text: "Go to Gmail and Calendar" },
    ]);
  });

  it("lists a connected sign-in among the working parts by its name", () => {
    const view = statusView(
      { overall: "healthy", subsystems: [part("google:grant", "connection", "healthy")] },
      () => "",
    );
    expect(view.working).toEqual(["Gmail and Calendar"]);
  });
});

describe("the sending browser's setup (NS-360 slice 2)", () => {
  const view = (health: "down" | "degraded") =>
    statusView(
      {
        overall: "degraded",
        subsystems: [part("worker:apply-browser", "setup", health, "Server reason")],
      },
      () => "",
    ).problems[0];

  it("says sending has no browser, points to the guide and links to where sending turns off", () => {
    const row = view("down");
    expect([row?.label, row?.meaning, row?.link]).toEqual([
      "Needs setting up",
      'Sending is on, but Northstar has no browser to send with. Set one up as "Turning things on" in the setup guide says.',
      { href: "/settings/features", text: "Go to What Northstar does for you" },
    ]);
  });

  it("says a headless shell can't fill other career sites' forms, with no link", () => {
    const row = view("degraded");
    expect([row?.label, row?.meaning, row?.link]).toEqual([
      "Needs setting up",
      HEADLESS_MEANING,
      null,
    ]);
  });

  it("counts both as needing a look", () => {
    expect(
      statusView(
        {
          overall: "degraded",
          subsystems: [part("worker:apply-browser", "setup", "down")],
        },
        () => "",
      ).needs,
    ).toBe(1);
  });

  it("keeps the down meaning in one place", () => {
    expect(NO_BROWSER_MEANING).toContain('"Turning things on" in the setup guide');
  });
});

describe("the sending pool stopped while sending may be on (NS-367)", () => {
  const row = (cause: "start_failed" | "setting_unreadable") =>
    statusView(
      {
        overall: "down",
        subsystems: [
          {
            subsystem: "worker:apply-browser",
            kind: "worker",
            health: "down",
            reason: "Server reason",
            retryAt: null,
            cause,
          },
        ],
      },
      () => "",
    ).problems[0];

  it("says the browser won't start, never that it is turned off, and links to where sending turns off", () => {
    const r = row("start_failed");
    expect([r?.label, r?.meaning, r?.link]).toEqual([
      "Not running",
      START_FAILED_MEANING,
      { href: "/settings/features", text: "Go to What Northstar does for you" },
    ]);
  });

  it("says the settings can't be read and sending stopped to be safe, with no link", () => {
    const r = row("setting_unreadable");
    expect([r?.label, r?.meaning, r?.link]).toEqual([
      "Not running",
      SETTING_UNREADABLE_MEANING,
      null,
    ]);
  });
});

describe("scoring's inputs (NS-379)", () => {
  const rows = (...codes: string[]) =>
    statusView(
      {
        overall: "degraded",
        subsystems: codes.map((code) => part(code, "setup", "degraded", "Server reason")),
      },
      () => "",
    ).problems;

  it("says jobs wait for a resume and links to Your resume", () => {
    const [row] = rows("scoring:resume");
    expect([row?.label, row?.meaning, row?.link]).toEqual([
      "Needs setting up",
      "Northstar can't score new jobs until you add your resume. It still saves them, and scores them once you add it.",
      { href: "/settings/resume", text: "Go to Your resume" },
    ]);
  });

  it("says jobs wait for job preferences and links to What jobs you want", () => {
    const [row] = rows("scoring:preferences");
    expect([row?.label, row?.meaning, row?.link]).toEqual([
      "Needs setting up",
      "Northstar can't score new jobs until you say what jobs you want. It still saves them, and scores them once you do.",
      { href: "/settings/jobs", text: "Go to What jobs you want" },
    ]);
  });

  it("counts each missing input as one thing that needs a look", () => {
    expect(
      statusView(
        {
          overall: "degraded",
          subsystems: [
            part("scoring:preferences", "setup", "degraded"),
            part("scoring:resume", "setup", "degraded"),
          ],
        },
        () => "",
      ).needs,
    ).toBe(2);
  });

  it("never takes a prototype name for a scoring part", () => {
    const [row] = rows("toString");
    expect([row?.meaning, row?.link]).toEqual([HEADLESS_MEANING, null]);
  });
});
