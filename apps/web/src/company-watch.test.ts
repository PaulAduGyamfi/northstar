import { describe, expect, it } from "vitest";
import { addWords, changeWords, type WatchRow, watchLines, watchName } from "./company-watch";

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
};

describe("watchName (NS-298)", () => {
  it("names a board by the link's own name and the site its jobs are listed on", () => {
    expect(watchName(ROW)).toBe("acme on Greenhouse");
  });

  it("names the monthly Hacker News thread in words", () => {
    expect(watchName({ ...ROW, kind: "hn_hiring", board: "whoishiring" })).toBe(
      "Hacker News: Who is hiring? (each month)",
    );
  });

  it("names a feed by its address", () => {
    expect(watchName({ ...ROW, kind: "feed", board: "https://example.com/jobs.xml" })).toBe(
      "https://example.com/jobs.xml",
    );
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

  it("says a board having trouble is still being tried", () => {
    expect(watchLines({ ...ROW, status: "backing_off" }).status).toBe("Having trouble");
  });

  it("says a stopped board stopped, and that Try again checks it now", () => {
    expect(watchLines({ ...ROW, status: "quarantined" })).toEqual({
      status: "Stopped",
      detail:
        "Northstar stopped after several tries that didn't work. Choose Try again to check it again now. 12 jobs found.",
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
      "Not added: that link isn't a company's job list Northstar can read. Paste the link to the company's jobs on Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday, like https://boards.greenhouse.io/acme.",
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
