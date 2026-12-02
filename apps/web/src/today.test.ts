import { describe, expect, it } from "vitest";
import { problemLine, todayCounts, todayMain } from "./today";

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
