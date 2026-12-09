import { describe, expect, it } from "vitest";
import {
  greetingFor,
  mainNote,
  problemLine,
  RECONNECT_WHY,
  SET_UP_SENDING_WHY,
  scheduleDay,
  todayCounts,
  todayMain,
  todayTiles,
  upNextLine,
} from "./today";

// Today's counts (NS-207, DSH-003), from the same lists the Queue and the handoff card show.

const list = (n: number) => ({ kind: "ok" as const, body: { items: Array.from({ length: n }) } });

describe("todayCounts", () => {
  it("counts the Queue's and the handoffs' own lists and links to them", () => {
    const rows = todayCounts(list(3), list(1));
    expect(rows.slice(0, 2)).toEqual([
      { label: "Waiting for your OK", href: "/approvals", value: "3" },
      { label: "Needs your hands", href: "#needs-your-hands", value: "1" },
    ]);
  });

  it("links to the handoff card only while there is one", () => {
    expect(todayCounts(list(0), list(0))[1]?.href).toBeNull();
  });

  it("says a count can't be read rather than showing 0", () => {
    const rows = todayCounts({ kind: "error", status: 503 }, { kind: "unreachable" });
    expect(rows.slice(0, 2).map((r) => r.value)).toEqual([
      "can't be read right now",
      "can't be read right now",
    ]);
  });

  it("lists only what is built: no row says it isn't set up yet (NS-296)", () => {
    expect(todayCounts(list(0), list(0)).map((r) => r.label)).toEqual([
      "Waiting for your OK",
      "Needs your hands",
    ]);
  });
});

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
      { label: "Review 1 waiting for your OK", href: "/approvals" },
      { label: "Review 4 waiting for your OK", href: "/approvals" },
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
      href: "#get-started",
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
      { label: "Finish setting up", href: "#get-started" },
      { label: "Finish 2 applications yourself", href: "#needs-your-hands" },
    ]);
  });

  it("says why under the button, pointing to the setup guide", () => {
    expect([mainNote(todayMain(0, 0, 0, null, true), null), SET_UP_SENDING_WHY]).toEqual([
      'Sending is on, but Northstar has no browser to send with. See "Turning things on" in the setup guide.',
      SET_UP_SENDING_WHY,
    ]);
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

describe("Today as a dashboard (NS-328 slice 4d)", () => {
  const funnel = (applied: number, responded: number) => ({
    kind: "ok" as const,
    body: {
      funnel: [
        { stage: "discovered", count: 9 },
        { stage: "applied", count: applied },
        { stage: "responded", count: responded },
      ],
    },
  });

  it("greets by the hour: morning from 5, afternoon from noon, evening from 6 PM", () => {
    expect([4, 5, 11, 12, 17, 18, 23].map(greetingFor)).toEqual([
      "Good evening",
      "Good morning",
      "Good morning",
      "Good afternoon",
      "Good afternoon",
      "Good evening",
      "Good evening",
    ]);
  });

  it("says why the Up next button is the next step, naming the oldest waiting job", () => {
    expect(upNextLine(todayMain(0, 0, 2), "Engineer at Acme")).toBe(
      "Engineer at Acme is waiting for your OK. Nothing is sent until you approve.",
    );
    expect(upNextLine(todayMain(0, 0, 0), null)).toBe("Nothing needs you right now.");
    expect(upNextLine(todayMain(1, 0, 0), null)).toBe(
      "Northstar needs a few details before it can apply for you.",
    );
  });

  it("counts the tiles from the Queue, the handoffs and the metrics report", () => {
    expect(todayTiles(list(3), list(1), funnel(7, 2)).map((t) => [t.value, t.href])).toEqual([
      ["3", "/approvals"],
      ["1", "#needs-your-hands"],
      ["7", "/pipeline"],
    ]);
  });

  it("says a tile can't be read rather than showing 0", () => {
    const tiles = todayTiles(
      { kind: "unreachable" },
      { kind: "unreachable" },
      {
        kind: "error",
        status: 503,
      },
    );
    expect(tiles.map((t) => t.value)).toEqual(Array(3).fill("can't be read right now"));
  });

  it("gives no reply tile until something records replies", () => {
    expect(todayTiles(list(0), list(0), funnel(1, 1)).map((t) => t.label)).toEqual([
      "Waiting for your OK",
      "Needs your hands",
      "Applications sent",
    ]);
  });

  it("names a day in the coming week as Today, Tomorrow or its weekday", () => {
    const now = new Date("2026-12-02T15:00:00Z");
    expect(
      ["2026-12-02T18:00:00Z", "2026-12-03T18:00:00Z", "2026-12-05T18:00:00Z"].map((d) =>
        scheduleDay(d, now, "UTC"),
      ),
    ).toEqual(["Today", "Tomorrow", "Saturday"]);
  });
});
