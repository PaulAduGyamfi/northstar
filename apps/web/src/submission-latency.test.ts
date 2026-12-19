import { describe, expect, it } from "vitest";
import { sentencesOf, tooHard } from "./readability";
import {
  durationWords,
  LATENCY_HEADING,
  LatencyBody,
  NO_PATH,
  sentLine,
  siteRows,
  skippedLine,
  stoppedLine,
  tierRows,
  windowLine,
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
  it("gives the usual time a send took to stop once there are enough", () => {
    expect(stoppedLine(many)).toBe(
      "25 sends stopped and came to you, usually after about 2 minutes.",
    );
  });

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

describe("readability", () => {
  it("keeps every line built from numbers easy to read", () => {
    const stats = [1, 2, 25].flatMap((n) =>
      [30, 95, 3600, 5400].map((t) => ({ n, enough: n >= 20, p50Seconds: t, p90Seconds: t * 2 })),
    );
    const lines = [
      ...stats.flatMap((s) => [sentLine(s), stoppedLine(s) ?? ""]),
      ...[1, 2, 25].map((skipped) => skippedLine(body({ skipped })) ?? ""),
      ...tierRows(body()).flatMap((r) => [r.name, ...r.lines]),
      ...siteRows(body()).flatMap((r) => [r.name, ...r.lines]),
      windowLine(body()),
      LATENCY_HEADING,
    ];
    const hard = lines.flatMap(sentencesOf).flatMap((s) => {
      const why = tooHard(s);
      return why ? [`${s} (${why})`] : [];
    });
    expect(hard).toEqual([]);
  });
});
