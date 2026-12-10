import { describe, expect, it } from "vitest";
import type { SeedResult, SeedSummary } from "./boards/seed.js";
import { discoverCommand, parseDiscoverySeed } from "./discover-cli.js";

// `jobs discover` (NS-330 slice 2): counts only, and nothing at all while it is off.

const SUMMARY: SeedSummary = {
  crawl: "CC-MAIN-2026-44",
  found: 120,
  known: 20,
  checked: 100,
  kept: 12,
  added: 12,
  failed: 3,
  left: 0,
  skipped: 0,
  patternsStopped: 0,
  pausedMidRun: false,
  capped: false,
};

async function run(result: SeedResult | null, argv = ["discover"], enabled = true) {
  const lines: string[] = [];
  let seeded = 0;
  const code = await discoverCommand(
    {
      enabled,
      seed: async () => {
        seeded++;
        if (result === null) throw new Error("not expected");
        return result;
      },
      print: (l) => lines.push(l),
    },
    argv,
  );
  return { code, lines, seeded };
}

describe("parseDiscoverySeed (NS-330)", () => {
  it("is off unless set to on, and refuses anything else", () => {
    expect(["on", "off", "", undefined, "yes"].map(parseDiscoverySeed)).toEqual([
      true,
      false,
      false,
      false,
      null,
    ]);
  });
});

describe("jobs discover (NS-330)", () => {
  it("reads nothing while DISCOVERY_SEED is off, and says how to turn it on", async () => {
    const r = await run(null, ["discover"], false);
    expect([r.code, r.seeded, r.lines]).toEqual([
      0,
      0,
      ["Finding companies through Common Crawl is off. Set DISCOVERY_SEED=on to turn it on."],
    ]);
  });

  it("prints a run's counts and where to remove a board", async () => {
    const r = await run({ status: "done", summary: SUMMARY });
    expect([r.code, r.lines]).toEqual([
      0,
      [
        "Common Crawl (CC-MAIN-2026-44) named 120 company job boards; 20 you already have.",
        "Checked 100: 12 had jobs you want, 12 added, 3 couldn't be read.",
        "Northstar checks the new boards every hour. Remove any in Companies to watch.",
      ],
    ]);
  });

  it("says when today's limit stopped it", async () => {
    const r = await run({ status: "done", summary: { ...SUMMARY, capped: true, left: 4 } });
    expect(r.lines[2]).toBe("Today's limit was reached. Run it again tomorrow for more.");
  });

  it("says boards are left for another day, since a second run the same day checks the same ones", async () => {
    const r = await run({ status: "done", summary: { ...SUMMARY, left: 40 } });
    expect(r.lines[2]).toBe("40 left to check. Run it again tomorrow for more.");
  });

  it("asks for job titles first when Paul has none", async () => {
    const r = await run({ status: "no_titles" });
    expect([r.code, r.lines]).toEqual([
      1,
      ["Set the job titles you want first: jobs prefs set titles <title, title>."],
    ]);
  });

  it("isn't this command for any other words", async () => {
    expect((await run(null, ["dupes"])).code).toBe(null);
  });

  it("prints its usage for extra words", async () => {
    const r = await run(null, ["discover", "now"]);
    expect([r.code, r.lines, r.seeded]).toEqual([1, ["usage: jobs discover"], 0]);
  });
});
