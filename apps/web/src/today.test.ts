import { describe, expect, it } from "vitest";
import { mainNote, problemLine, RECONNECT_WHY, scheduleDay, todayMain } from "./today";

// Activity's next step and lines, kept from Today (NS-328; NS-366 removed the old dashboard's
// greeting, number tiles and funnel picture, and their tests, at Paul's word: "Don't leave stale
// code remove it").

describe("todayMain (NS-328)", () => {
  it("points to setting up, then applications to finish yourself, then your OK, then finding jobs", () => {
    expect([
      todayMain(2, 1, 3),
      todayMain(0, 2, 1),
      todayMain(0, 1, 0),
      todayMain(0, 0, 1),
      todayMain(null, null, 4),
      todayMain(0, 0, 0),
      todayMain(null, null, null),
    ]).toEqual([
      { label: "Finish setting up", href: "#get-started" },
      { label: "Finish 2 applications yourself", href: "#needs-your-hands" },
      { label: "Finish 1 application yourself", href: "#needs-your-hands" },
      { label: "Review 1 item in To approve", href: "/approvals" },
      { label: "Review 4 items in To approve", href: "/approvals" },
      { label: "Find jobs", href: "/jobs" },
      { label: "Find jobs", href: "/jobs" },
    ]);
  });
});

describe("a broken Gmail and Calendar sign-in on Today (NS-360)", () => {
  it("gives the button that goes straight to reconnecting when that is what's left first", () => {
    expect(todayMain(2, 1, 3, "googleWorking")).toEqual({
      label: "Reconnect Gmail and Calendar",
      href: "/settings/google",
    });
  });

  it("keeps Finish setting up when something else is left first", () => {
    expect(todayMain(2, 0, 0, "resume")).toEqual({
      label: "Finish setting up",
      href: "/settings/resume",
    });
  });

  it("says why reconnecting is next under the button, and who waits under Review", () => {
    expect([
      mainNote(todayMain(1, 0, 0, "googleWorking"), "Backend Engineer at Globex"),
      mainNote(todayMain(0, 0, 2), "Backend Engineer at Globex"),
      mainNote(todayMain(0, 0, 0), null),
    ]).toEqual([RECONNECT_WHY, "Backend Engineer at Globex", null]);
  });
});

describe("sending with no browser on Today (NS-360 slice 2)", () => {
  it("points the main button to Status, after setup but before handoffs and approvals", () => {
    expect([
      todayMain(0, 2, 3, null, true),
      todayMain(1, 2, 3, "resume", true),
      todayMain(0, 2, 3, null, false),
    ]).toEqual([
      { label: "Set up sending", href: "/health" },
      { label: "Finish setting up", href: "/settings/resume" },
      { label: "Finish 2 applications yourself", href: "#needs-your-hands" },
    ]);
  });

  it("says why under the button, pointing to the setup guide", () => {
    expect(mainNote(todayMain(0, 0, 0, null, true), null)).toBe(
      'Sending is on, but Northstar has no browser to send with. See "Turning things on" in the setup guide.',
    );
  });
});

describe("problemLine (NS-328)", () => {
  it("says how many things need a look, and nothing when none do or it can't tell", () => {
    expect([problemLine(1), problemLine(3), problemLine(0), problemLine(null)]).toEqual([
      "One thing needs a look.",
      "3 things need a look.",
      null,
      null,
    ]);
  });
});

describe("scheduleDay", () => {
  it("names a day in the coming week as Today, Tomorrow or its weekday", () => {
    const now = new Date("2026-12-02T15:00:00Z");
    expect(
      ["2026-12-02T18:00:00Z", "2026-12-03T18:00:00Z", "2026-12-05T18:00:00Z"].map((d) =>
        scheduleDay(d, now, "UTC"),
      ),
    ).toEqual(["Today", "Tomorrow", "Saturday"]);
  });
});
