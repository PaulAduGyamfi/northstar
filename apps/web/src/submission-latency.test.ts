import { describe, expect, it } from "vitest";
import {
  durationWords,
  LatencyBody,
  NO_PATH,
  sentLine,
  siteRows,
  skippedLine,
  stoppedLine,
  tierRows,
} from "./submission-latency";

const none = { n: 0, enough: false, p50Seconds: null, p90Seconds: null };
const many = { n: 25, enough: true, p50Seconds: 95, p90Seconds: 230 };
const few = { n: 3, enough: false, p50Seconds: null, p90Seconds: null };

const body = (over: Partial<LatencyBody> = {}): LatencyBody =>
  LatencyBody.parse({
    windowDays: 30,
    minSample: 20,
    skipped: 0,
    tiers: [
      { tier: "api", noPath: true, outcomes: { submitted: none, stopped: none } },
      { tier: "compiled", noPath: false, outcomes: { submitted: many, stopped: few } },
      { tier: "fallback", noPath: false, outcomes: { submitted: few, stopped: none } },
    ],
    sites: [
      { ats: "greenhouse", tier: "compiled", outcomes: { submitted: many, stopped: few } },
      { ats: "generic", tier: "fallback", outcomes: { submitted: few, stopped: none } },
    ],
    ...over,
  });

describe("durationWords", () => {
  it("says a time the way a person would, never in seconds", () => {
    expect([30, 59, 60, 95, 3540, 3600, 5400].map(durationWords)).toEqual([
      "under a minute",
      "under a minute",
      "about 1 minute",
      "about 2 minutes",
      "about 59 minutes",
      "about 1 hour",
      "about 1.5 hours",
    ]);
  });
});

describe("sentLine", () => {
  it("gives the usual time and nine in ten from enough sends", () => {
    expect(sentLine(many)).toBe(
      "Usually about 2 minutes. Nine in ten took about 4 minutes or less. (25 sent)",
    );
  });

  it("says too few yet below the minimum, never a time", () => {
    expect(sentLine(few)).toBe("3 sent, too few yet to say how long it usually takes.");
  });

  it("says none sent yet when nothing went out", () => {
    expect(sentLine(none)).toBe("None sent yet.");
  });
});

describe("stoppedLine", () => {
  it("counts sends that came to Paul and says nothing when none did", () => {
    expect([stoppedLine(few), stoppedLine(none)]).toEqual([
      "3 sends stopped and came to you.",
      null,
    ]);
  });
});

describe("tierRows", () => {
  it("names each way of sending and says the API way has no path yet", () => {
    expect(tierRows(body())).toEqual([
      { key: "api", name: "Sent straight to the job site", lines: [NO_PATH] },
      {
        key: "compiled",
        name: "Job sites Northstar knows well",
        lines: [
          "Usually about 2 minutes. Nine in ten took about 4 minutes or less. (25 sent)",
          "3 sends stopped and came to you.",
        ],
      },
      {
        key: "fallback",
        name: "Other career sites",
        lines: ["3 sent, too few yet to say how long it usually takes."],
      },
    ]);
  });

  it("leaves out a way of sending it has no words for", () => {
    const b = body({
      tiers: [{ tier: "toString", noPath: false, outcomes: { submitted: many, stopped: none } }],
    });
    expect(tierRows(b)).toEqual([]);
  });
});

describe("siteRows", () => {
  it("names only the job sites Northstar knows well, never a company's own site", () => {
    expect(siteRows(body()).map((r) => r.name)).toEqual(["Greenhouse"]);
  });

  it("leaves out an unknown site code", () => {
    const b = body({
      sites: [
        { ats: "constructor", tier: "compiled", outcomes: { submitted: many, stopped: none } },
      ],
    });
    expect(siteRows(b)).toEqual([]);
  });
});

describe("skippedLine", () => {
  it("says how many sends were left out, and nothing when none were", () => {
    expect([
      skippedLine(body()),
      skippedLine(body({ skipped: 1 })),
      skippedLine(body({ skipped: 2 })),
    ]).toEqual([
      null,
      "1 send had times that didn't add up, so it is left out.",
      "2 sends had times that didn't add up, so they are left out.",
    ]);
  });
});
