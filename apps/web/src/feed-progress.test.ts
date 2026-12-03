import { describe, expect, it } from "vitest";
import { showAllLabel } from "../app/live-feed";
import { type FeedItem, feedDays } from "./feed-cards";
import { foldTitle, jobCardTitle, stageOf, stageOfItem } from "./feed-progress";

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
  it("gathers every line about the job into one card headed by where it stands", () => {
    const [day] = feedDays(JOURNEY, NOW, "UTC", { byJob: true });
    expect([day?.cards.length, day?.cards[0]?.title, day?.cards[0]?.items.length]).toEqual([
      1,
      "Northstar applied to Backend Engineer at Globex",
      13,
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

describe("settings and routine checks", () => {
  it("gathers a day's settings into one card wherever they fall, and keeps a pause on its own", () => {
    const lines = [
      item("features.setting_changed", 1, { jobKey: null, subject: null, actor: "user" }),
      item("kill_switch.set", 2, { jobKey: null, subject: null, actor: "user" }),
      item("preferences.changed", 3, { jobKey: null, subject: null, actor: "user" }),
      item("source.polled", 4, { jobKey: null, subject: null }),
      item("source.polled", 5, { jobKey: null, subject: null }),
    ];
    const [day] = feedDays(lines, NOW, "UTC", { byJob: true });
    expect(day?.cards.map((c) => c.title)).toEqual([
      "You changed 2 settings",
      "line for kill_switch.set",
      "Northstar checked your job boards 2 times",
    ]);
  });

  it("sums only what is true of every line", () => {
    const polled = item("source.polled", 1);
    const rescored = item("preferences.rescored", 1);
    expect([
      foldTitle("settings", [polled]),
      foldTitle("routine", [polled]),
      foldTitle("routine", [polled, rescored]),
    ]).toEqual([
      "You changed a setting",
      "Northstar checked your job boards",
      "Northstar did 2 routine checks",
    ]);
  });
});

describe("the tap that opens a gathered card", () => {
  it("names what is behind it", () => {
    expect([
      showAllLabel("job", 1),
      showAllLabel("job", 14),
      showAllLabel("settings", 4),
      showAllLabel("routine", 2),
    ]).toEqual(["Show the step", "Show all 14 steps", "Show all 4 changes", "Show all 2 checks"]);
  });
});
