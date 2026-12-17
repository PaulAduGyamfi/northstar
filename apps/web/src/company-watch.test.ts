import { describe, expect, it } from "vitest";
import {
  addWords,
  changeWords,
  DISCOVERY_PAUSED,
  discoveryButton,
  discoveryReason,
  discoveryWords,
  foundCountLine,
  foundLine,
  type WatchRow,
  watchLines,
  watchName,
} from "./company-watch";

// "Companies to watch" (NS-298 slice 3): each board and every answer in plain words. Synthetic
// boards only.

const ROW: WatchRow = {
  id: "00000000-0000-4000-8000-000000000001",
  kind: "greenhouse",
  board: "acme",
  tier: 2,
  status: "ok",
  lastReadMinutesAgo: 4,
  jobsFound: 12,
  foundByNorthstar: false,
};

describe("watchName (NS-298)", () => {
  it("names a board by the link's own name and the site its jobs are listed on", () => {
    expect(watchName(ROW)).toBe("acme on Greenhouse");
  });

  it("names the monthly hiring list in plain words, never its source (NS-484)", () => {
    expect(watchName({ ...ROW, kind: "hn_hiring", board: "whoishiring" })).toBe(
      "A monthly hiring list you added",
    );
  });

  it("names a job list Paul added in words, not by its address", () => {
    expect(watchName({ ...ROW, kind: "feed", board: "https://example.com/jobs.xml" })).toBe(
      "A job list you added",
    );
  });

  it("names a Workday board by the company's own part of it", () => {
    expect(watchName({ ...ROW, kind: "workday", board: "acme.wd5/External" })).toBe(
      "acme on Workday",
    );
  });
});

describe("foundLine (NS-317)", () => {
  it("says Northstar added a board it found, and that Paul can remove it", () => {
    expect(foundLine({ ...ROW, foundByNorthstar: true })).toBe(
      "Northstar added this one. A saved job had a link to it. Remove it if you don't want it.",
    );
  });

  it("says nothing about a board Paul added", () => {
    expect(foundLine(ROW)).toBeNull();
  });
});

describe("watchLines (NS-298)", () => {
  it("says a working board is checked at its pace, when it was last checked and what it found", () => {
    expect(watchLines(ROW)).toEqual({
      status: "Checking",
      detail: "Checked every 20 minutes. Last checked 4 minutes ago. 12 jobs found.",
    });
  });

  it("says a board not checked yet is not checked yet", () => {
    expect(watchLines({ ...ROW, tier: 1, lastReadMinutesAgo: null, jobsFound: 1 }).detail).toBe(
      "Checked every 10 minutes. Not checked yet. 1 job found.",
    );
  });

  it("counts hours and days once minutes run long", () => {
    expect(watchLines({ ...ROW, lastReadMinutesAgo: 130 }).detail).toContain("2 hours ago");
    expect(watchLines({ ...ROW, lastReadMinutesAgo: 60 * 24 * 3 }).detail).toContain("3 days ago");
  });

  it("says a board having trouble is still being tried, and when a check last worked", () => {
    expect(watchLines({ ...ROW, status: "backing_off", lastReadMinutesAgo: 180 })).toEqual({
      status: "Having trouble",
      detail:
        "The last tries didn't work; Northstar keeps trying, less often for now. Last check that worked: 3 hours ago. 12 jobs found.",
    });
  });

  it("says a stopped board stopped, and that Try again checks it now", () => {
    expect(watchLines({ ...ROW, status: "quarantined" })).toEqual({
      status: "Checked now and then",
      detail:
        "Its checks didn't work, so Northstar checks it once a day or less. Choose Try again to check it now. 12 jobs found.",
    });
  });
});

describe("addWords (NS-298)", () => {
  it("says a new company was added", () => {
    expect(addWords(200, { status: "added" })).toBe(
      "Added. Northstar checks it for new jobs from now on.",
    );
  });

  it("says a company already watched is already watched", () => {
    expect(addWords(200, { status: "exists" })).toBe("You're already watching that company.");
  });

  it("says which links work when the link isn't a job list, with no code", () => {
    expect(addWords(400, { error: "not_a_board" })).toBe(
      "Not added: that link isn't a company's job list Northstar can read. Paste the link to the company's jobs page, like https://boards.greenhouse.io/acme. It can be on Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday.",
    );
  });

  it("asks to sign in again on 401, and to try later otherwise", () => {
    expect([addWords(401, {}), addWords(503, {})]).toEqual([
      "Not added: sign in again.",
      "Not added. Try again in a moment.",
    ]);
  });
});

describe("changeWords (NS-298)", () => {
  it("says what Remove and Try again did", () => {
    expect([changeWords("remove", 200), changeWords("retry", 200)]).toEqual([
      "Stopped watching it.",
      "It will be checked again now.",
    ]);
  });

  it("says a company no longer on the list is gone", () => {
    expect(changeWords("retry", 404)).toBe("That company isn't on your list any more.");
  });
});

describe("finding new companies (NS-330 slice 4)", () => {
  it("says how many companies Northstar found, in words for none, one and many", () => {
    expect([foundCountLine(0), foundCountLine(1), foundCountLine(7)]).toEqual([
      "Northstar hasn't added any companies by itself yet.",
      "Northstar is watching 1 company it found.",
      "Northstar is watching 7 companies it found.",
    ]);
  });

  it("offers Stop while it is on and Start while it is stopped", () => {
    expect([discoveryButton(true), discoveryButton(false)]).toEqual([
      "Stop finding new companies",
      "Start finding new companies",
    ]);
  });

  it("stores a reason that says what Paul did and where", () => {
    expect([discoveryReason(true), discoveryReason(false)]).toEqual([
      "Stopped finding new companies from Companies to watch",
      "Started finding new companies from Companies to watch",
    ]);
  });

  it("says a stop keeps the companies already added, and a failure changed nothing", () => {
    expect([DISCOVERY_PAUSED, discoveryWords(500), discoveryWords(401)]).toEqual([
      "Northstar isn't adding new companies right now. It still checks the ones it already added.",
      "That didn't work. Nothing changed. Try again.",
      "You've been signed out. Sign in again.",
    ]);
  });
});
