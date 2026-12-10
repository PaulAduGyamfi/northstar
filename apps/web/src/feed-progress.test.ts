import { describe, expect, it } from "vitest";
import { foldsBehindTap, showAllLabel } from "../app/live-feed";
import { type FeedItem, feedDays } from "./feed-cards";
import {
  foldTitle,
  jobCardTitle,
  SETTINGS_TYPES,
  STANDS_ALONE,
  stageOf,
  stageOfItem,
} from "./feed-progress";

// Today's feed by application (NS-318 slice 2a). Invented jobs and times only.

const NOW = new Date("2026-12-03T15:00:00Z");
const JOB = "Backend Engineer at Globex";
let n = 0;
function item(type: string, minutesAgo: number, over: Partial<FeedItem> = {}): FeedItem {
  n += 1;
  return {
    position: String(1000 - n),
    occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
    type,
    actor: "system",
    line: `line for ${type}`,
    subject: JOB,
    jobKey: "k1",
    ...over,
  };
}

// The journey the acceptance run showed for one job, newest first as the feed sends it.
const JOURNEY = [
  item("application.submitted", 1),
  item("apply_submission.submitted", 1, { subject: JOB }),
  item("application.submitting", 2),
  item("apply_submission.claimed", 2),
  item("approval.decided", 3, { actor: "user" }),
  item("application.awaiting_approval", 4),
  item("approval.requested", 4),
  item("job.form_read", 5),
  item("resume.tailored", 5),
  item("application.queued", 6),
  item("job.fresh_alert", 6),
  item("job.scored", 6),
  item("job.ingested", 7),
];

describe("one job's day as one card", () => {
  it("gathers the job's lines into one card headed by where it stands, Paul's decision beside it", () => {
    const [day] = feedDays(JOURNEY, NOW, "UTC", { byJob: true });
    expect(
      day?.cards.map((c) => [c.group ?? "alone", c.items.length, c.group ? c.title : ""]),
    ).toEqual([
      ["job", 12, "Northstar applied to Backend Engineer at Globex"],
      ["alone", 1, ""],
    ]);
  });

  it("keeps the card's key the same as newer lines join it", () => {
    const before = feedDays(JOURNEY.slice(2), NOW, "UTC", { byJob: true })[0]?.cards[0]?.key;
    const after = feedDays(JOURNEY, NOW, "UTC", { byJob: true })[0]?.cards[0]?.key;
    expect(after).toBe(before);
  });

  it("keeps two jobs apart, and a line with no job on its own", () => {
    const other = item("job.scored", 3, { jobKey: "k2", subject: "Data Engineer at Initech" });
    const alone = item("dead_letter.recorded", 2, { jobKey: null, subject: null });
    const [day] = feedDays([alone, ...JOURNEY.slice(0, 3), other], NOW, "UTC", { byJob: true });
    expect(day?.cards.map((c) => [c.group ?? "line", c.items.length])).toEqual([
      ["line", 1],
      ["job", 3],
      ["job", 1],
    ]);
  });

  it("leaves an application's own timeline line by line", () => {
    const [day] = feedDays(JOURNEY, NOW, "UTC");
    expect(day?.cards.every((c) => c.group === undefined)).toBe(true);
  });
});

describe("where an application stands", () => {
  it("reads the newest line that says, whatever the order given", () => {
    expect([stageOf(JOURNEY), stageOf([...JOURNEY].reverse())]).toEqual(["applied", "applied"]);
  });

  it("says each stage in a plain sentence", () => {
    const at = (type: string, actor = "system") => jobCardTitle([item(type, 1, { actor })]);
    expect([
      at("job.scored"),
      at("job.fresh_alert"),
      at("resume.tailored"),
      at("application.awaiting_approval"),
      at("apply_submission.claimed"),
      at("application.submitted", "user"),
      at("apply_submission.needs_human"),
      at("application.in_process"),
      at("application.offer"),
      at("application.rejected"),
    ]).toEqual([
      "Northstar found Backend Engineer at Globex",
      "Northstar found Backend Engineer at Globex, a strong fit for you",
      "Northstar is getting your application to Backend Engineer at Globex ready",
      "Your application to Backend Engineer at Globex is waiting for your OK",
      "Northstar is sending your application to Backend Engineer at Globex",
      "You applied to Backend Engineer at Globex",
      "Your application to Backend Engineer at Globex needs you",
      "You're interviewing for Backend Engineer at Globex",
      "You have an offer for Backend Engineer at Globex",
      "Your application to Backend Engineer at Globex is closed",
    ]);
  });

  it("says nothing about the stage for a line that doesn't, so an older one decides", () => {
    expect([
      stageOfItem({ type: "approval.decided", actor: "user" }),
      stageOfItem({ type: "application.unknown_status", actor: "system" }),
      stageOf([item("approval.decided", 1), item("application.awaiting_approval", 2)]),
    ]).toEqual([null, null, "waiting"]);
  });

  it("falls back to the newest line with the job's name when no line says", () => {
    expect(jobCardTitle([item("mail.linked", 1, { line: "Matched an email" })])).toBe(
      "Matched an email (Backend Engineer at Globex)",
    );
  });
});

describe("settings, and lines that always stand alone", () => {
  it("gathers a day's settings into one card wherever they fall, and keeps a pause on its own", () => {
    const lines = [
      item("features.setting_changed", 1, { jobKey: null, subject: null, actor: "user" }),
      item("kill_switch.set", 2, { jobKey: null, subject: null, actor: "user" }),
      item("preferences.changed", 3, { jobKey: null, subject: null, actor: "user" }),
    ];
    const [day] = feedDays(lines, NOW, "UTC", { byJob: true });
    expect(day?.cards.map((c) => c.title)).toEqual([
      "You changed 2 settings",
      "line for kill_switch.set",
    ]);
  });

  // Review: a board read can fail, and the page can't tell which without reading the line.
  it("never sums the job boards' reads, so a failed read stays visible", () => {
    const lines = [
      item("source.polled", 1, { jobKey: null, subject: null, line: "Couldn't read a board" }),
      item("source.polled", 2, { jobKey: null, subject: null, line: "Read a board: 1 new" }),
    ];
    const [day] = feedDays(lines, NOW, "UTC", { byJob: true });
    expect(day?.cards.map((c) => c.title)).toEqual([
      "Couldn't read a board",
      "Read a board: 1 new",
    ]);
  });

  // Review: a decision on something sent under Paul's name, or a push he never got, is never
  // folded into a job's card, whose title could then say the opposite.
  it("keeps decisions, withdrawals, undone approvals and undelivered pushes out of a job's card", () => {
    for (const type of [
      "approval.decided",
      "approval.undone",
      "approval.withdrawn",
      "push.not_delivered",
    ]) {
      const lines = [item(type, 1, { actor: "user" }), item("application.awaiting_approval", 2)];
      const [day] = feedDays(lines, NOW, "UTC", { byJob: true });
      expect([type, day?.cards.map((c) => c.group ?? "alone")]).toEqual([type, ["alone", "job"]]);
    }
    expect(STANDS_ALONE.has("approval.policies_set")).toBe(true);
  });

  it("counts a postal address save among the day's settings (NS-391)", () => {
    expect([
      SETTINGS_TYPES.has("profile.address_set"),
      SETTINGS_TYPES.has("profile.contact_set"),
    ]).toEqual([true, true]);
  });

  it("sums only what is true of every line", () => {
    expect([foldTitle([item("profile.setting_set", 1)]), foldTitle(JOURNEY.slice(0, 3))]).toEqual([
      "You changed a setting",
      "You changed 3 settings",
    ]);
  });
});

describe("a confirmation keeps who sent the application", () => {
  it("says nothing on its own, so Paul's own send still reads as his", () => {
    expect([
      stageOfItem({ type: "application.confirmed", actor: "system" }),
      jobCardTitle([
        item("application.confirmed", 1),
        item("application.submitted", 2, { actor: "user" }),
      ]),
    ]).toEqual([null, "You applied to Backend Engineer at Globex"]);
  });

  it("says a job's posting closed, application or not", () => {
    expect(jobCardTitle([item("job.closed", 1), item("job.scored", 2)])).toBe(
      "The posting for Backend Engineer at Globex has closed",
    );
  });
});

describe("the tap that opens a gathered card", () => {
  it("names what is behind it", () => {
    expect([showAllLabel("job", 1), showAllLabel("job", 14), showAllLabel("settings", 4)]).toEqual([
      "Show the step",
      "Show all 14 steps",
      "Show all 4 changes",
    ]);
  });
});

describe("a gathered card of one line", () => {
  it("shows its one line instead of a tap that opens the same line", () => {
    expect([
      foldsBehindTap({ group: "job", items: [1] }),
      foldsBehindTap({ group: "job", items: [1, 2] }),
      foldsBehindTap({ group: "settings", items: [1, 2, 3] }),
      foldsBehindTap({ items: [1, 2] }),
    ]).toEqual([false, true, true, false]);
  });
});
