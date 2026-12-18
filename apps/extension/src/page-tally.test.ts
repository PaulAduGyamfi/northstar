import { describe, expect, it } from "vitest";
import {
  addPage,
  MARK_STEPS,
  markSubmitted,
  NEXT_PAGE_STEPS,
  nextPage,
  northstarPage,
  OPEN_FAILED,
  type PageTally,
  readTally,
  TALLY_TTL_MS,
  tallyFor,
  tallyLines,
} from "./page-tally.js";

// The popup's per-page tally on a multi-page form (NS-524): counts and Northstar's own link only.
// Invented ids and example hosts only.

const APP = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
const OTHER = "1c7a4f9e-7b66-4d8f-8a63-6e7c3a9b2d02";
const PAGE = `http://northstar.localhost:3100/pipeline/${APP}`;
const NOW = 1_800_000_000_000;

describe("northstarPage (NS-524)", () => {
  it("keeps the application's page in Northstar on a local host", () => {
    expect([
      northstarPage(PAGE),
      northstarPage(`http://127.0.0.1:3100/pipeline/${APP}`),
      northstarPage(`https://localhost/pipeline/${APP}`),
    ]).toEqual([
      PAGE,
      `http://127.0.0.1:3100/pipeline/${APP}`,
      `https://localhost/pipeline/${APP}`,
    ]);
  });

  it("drops any other address, so the popup never opens a page it can't vouch for", () => {
    for (const bad of [
      `https://evil.example.com/pipeline/${APP}`,
      `http://northstar.localhost.example.com/pipeline/${APP}`,
      `http://user:pass@localhost/pipeline/${APP}`,
      `http://localhost/pipeline/${APP}?next=https://example.com`,
      `http://localhost/pipeline/${APP}#x`,
      `http://localhost/approvals/${APP}`,
      `http://localhost/pipeline/${APP}/extra`,
      "http://localhost/pipeline/not-an-id",
      `javascript:alert(1)//localhost/pipeline/${APP}`,
      `file:///pipeline/${APP}`,
      42,
      null,
    ])
      expect(northstarPage(bad), String(bad)).toBe(null);
  });
});

describe("addPage (NS-524)", () => {
  it("starts a tally at page 1 and adds each next page for the same application", () => {
    const one = addPage(null, PAGE, 7, { filled: 8, skipped: 1, needsClick: 2 }, NOW);
    const two = addPage(one, PAGE, 7, { filled: 5, skipped: 0, needsClick: 0 }, NOW + 60_000);
    expect(two).toEqual({
      page: PAGE,
      tab: 7,
      pages: [
        { filled: 8, skipped: 1, needsClick: 2 },
        { filled: 5, skipped: 0, needsClick: 0 },
      ],
      at: NOW + 60_000,
    });
  });

  it("starts over for another application", () => {
    const one = addPage(null, PAGE, 7, { filled: 8, skipped: 1, needsClick: 2 }, NOW);
    const other = `http://northstar.localhost:3100/pipeline/${OTHER}`;
    expect(addPage(one, other, 7, { filled: 2, skipped: 0, needsClick: 0 }, NOW).pages).toEqual([
      { filled: 2, skipped: 0, needsClick: 0 },
    ]);
  });

  it("starts over once the last page is older than the tally's life", () => {
    const one = addPage(null, PAGE, 7, { filled: 8, skipped: 1, needsClick: 2 }, NOW);
    expect(
      addPage(one, PAGE, 7, { filled: 1, skipped: 0, needsClick: 0 }, NOW + TALLY_TTL_MS + 1).pages,
    ).toEqual([{ filled: 1, skipped: 0, needsClick: 0 }]);
  });
});

describe("readTally (NS-524)", () => {
  const stored: PageTally = {
    page: PAGE,
    tab: 7,
    pages: [{ filled: 3, skipped: 0, needsClick: 1 }],
    at: NOW,
  };

  it("reads back a stored tally while it is fresh", () => {
    expect(readTally(JSON.stringify(stored), NOW + 1_000)).toEqual(stored);
  });

  it("reads nothing from an old, malformed or tampered record", () => {
    for (const raw of [
      JSON.stringify(stored),
      "not json",
      JSON.stringify({ ...stored, page: "https://evil.example.com/" }),
      JSON.stringify({ ...stored, pages: [{ filled: -1, skipped: 0, needsClick: 0 }] }),
      JSON.stringify({ ...stored, pages: [{ filled: 1, skipped: 0, needsClick: 0, value: "x" }] }),
      JSON.stringify({ ...stored, pages: [] }),
      undefined,
    ])
      expect(readTally(raw, NOW + TALLY_TTL_MS + 1)).toBe(null);
  });
});

describe("tallyLines (NS-524)", () => {
  it("says each page's counts in words, leaving out the parts that are zero", () => {
    expect(
      tallyLines({
        page: PAGE,
        tab: 7,
        pages: [
          { filled: 8, skipped: 1, needsClick: 2 },
          { filled: 5, skipped: 0, needsClick: 0 },
          { filled: 1, skipped: 2, needsClick: 1 },
        ],
        at: NOW,
      }),
    ).toEqual([
      "Page 1: 8 filled, 1 couldn't be filled, 2 need your click.",
      "Page 2: 5 filled.",
      "Page 3: 1 filled, 2 couldn't be filled, 1 needs your click.",
    ]);
  });
});

describe("the tally's tab (NS-524)", () => {
  it("starts over when a page is filled in another tab", () => {
    const one = addPage(null, PAGE, 7, { filled: 8, skipped: 1, needsClick: 2 }, NOW);
    expect(addPage(one, PAGE, 9, { filled: 1, skipped: 0, needsClick: 0 }, NOW).pages).toEqual([
      { filled: 1, skipped: 0, needsClick: 0 },
    ]);
  });

  it("shows a tally only in the tab its pages were filled in", () => {
    const tally = addPage(null, PAGE, 7, { filled: 8, skipped: 1, needsClick: 2 }, NOW);
    expect([tallyFor(tally, 7), tallyFor(tally, 9), tallyFor(tally, undefined)]).toEqual([
      tally,
      null,
      null,
    ]);
  });
});

describe("the popup's two buttons (NS-524)", () => {
  function actions(tally: PageTally | null, activeTab = 7) {
    const order: string[] = [];
    return {
      order,
      ports: {
        read: async () => tally,
        remove: async () => {
          order.push("remove");
        },
        open: async (url: string) => {
          order.push(`open ${url}`);
        },
        activeTabId: async () => activeTab,
      },
    };
  }
  const tally = (): PageTally => ({
    page: PAGE,
    tab: 7,
    pages: [{ filled: 8, skipped: 1, needsClick: 2 }],
    at: NOW,
  });

  it("Get the next page ready opens only the application's page in Northstar, and arms nothing", async () => {
    const a = actions(tally());
    expect([await nextPage(a.ports), a.order]).toEqual([NEXT_PAGE_STEPS, [`open ${PAGE}`]]);
  });

  it("Mark as submitted clears the tally before it opens Northstar, where Paul says he applied", async () => {
    const a = actions(tally());
    expect([await markSubmitted(a.ports), a.order]).toEqual([
      MARK_STEPS,
      ["remove", `open ${PAGE}`],
    ]);
  });

  it("opens nothing for another tab's tally or with no tally", async () => {
    const other = actions(tally(), 9);
    const none = actions(null);
    expect([
      await nextPage(other.ports),
      await markSubmitted(other.ports),
      await nextPage(none.ports),
      other.order,
      none.order,
    ]).toEqual([OPEN_FAILED, OPEN_FAILED, OPEN_FAILED, [], []]);
  });

  it("says Chrome didn't open Northstar when opening the tab fails", async () => {
    const a = actions(tally());
    a.ports.open = async () => {
      throw new Error("blocked");
    };
    expect(await nextPage(a.ports)).toBe(OPEN_FAILED);
  });
});
