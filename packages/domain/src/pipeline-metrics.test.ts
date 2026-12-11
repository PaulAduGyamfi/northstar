import { describe, expect, it } from "vitest";
import type { ApplicationStatus } from "./application-status.js";
import {
  type ApplicationHistory,
  MIN_SAMPLE,
  MINUTES_PER_APPLICATION,
  pipelineMetrics,
  rate,
  results,
  timeToApplyBucket,
  weekStartIn,
} from "./pipeline-metrics.js";

// Pipeline metrics (NS-208) from synthetic status histories.

const T0 = Date.parse("2026-11-01T00:00:00Z");
const day = (n: number) => new Date(T0 + n * 24 * 60 * 60 * 1000);

function history(
  path: [ApplicationStatus, number][],
  over: Partial<ApplicationHistory> = {},
): ApplicationHistory {
  return {
    createdAt: day(0),
    source: "greenhouse",
    fitBand: "queue",
    postedAt: day(0),
    moves: path.map(([to, d]) => ({ to, at: day(d) })),
    ...over,
  };
}

const applied = (submitDay: number) => history([["submitted", submitDay]]);
const repliedIn = (submitDay: number, replyDay: number, to: ApplicationStatus = "rejected") =>
  history([
    ["submitted", submitDay],
    [to, replyDay],
  ]);

describe("rate", () => {
  it(`says not enough data below ${MIN_SAMPLE}, and gives the rate with its interval from there`, () => {
    const small = rate(5, MIN_SAMPLE - 1);
    const big = rate(10, 40);
    expect([small, big.rate, (big.low ?? 1) < 0.25, (big.high ?? 0) > 0.25]).toEqual([
      { k: 5, n: 19, enough: false, rate: null, low: null, high: null },
      0.25,
      true,
      true,
    ]);
  });
});

describe("pipelineMetrics", () => {
  it("counts each funnel stage from the status moves", () => {
    const hs = [
      history([["queued", 0]]),
      applied(1),
      repliedIn(1, 5, "rejected"),
      repliedIn(1, 3, "in_process"),
      history([
        ["submitted", 2],
        ["in_process", 4],
        ["offer", 9],
      ]),
      history([
        ["submitted", 2],
        ["ghosted", 30],
      ]),
    ];
    const m = pipelineMetrics(hs);
    expect(m.funnel.map((f) => [f.stage, f.count, f.fromPrevious?.k, f.fromPrevious?.n])).toEqual([
      ["discovered", 6, undefined, undefined],
      ["applied", 5, 5, 6],
      ["responded", 3, 3, 5],
      ["interviewing", 2, 2, 3],
      ["offer", 1, 1, 2],
    ]);
  });

  it("counts an offer as interviewing even without a recorded interview, but a rejection as not", () => {
    const m = pipelineMetrics([repliedIn(1, 9, "offer"), repliedIn(1, 3, "rejected")]);
    expect(m.funnel.map((f) => f.count)).toEqual([2, 2, 2, 1, 1]);
  });

  it("gives the median days to apply and to the first reply", () => {
    const m = pipelineMetrics([repliedIn(1, 5), repliedIn(3, 4), applied(2)]);
    expect(m.timeInStage).toEqual({
      toApply: { days: 2, n: 3 },
      toResponse: { days: 2.5, n: 2 },
    });
  });

  it("ignores a reply recorded before the application went out", () => {
    const odd = history([
      ["rejected", 1],
      ["submitted", 2],
    ]);
    expect(pipelineMetrics([odd]).funnel[2]?.count).toBe(0);
  });

  it("breaks the response rate down by source, band and time to apply, with sample sizes", () => {
    const many = (n: number, make: () => ApplicationHistory) => Array.from({ length: n }, make);
    const hs = [
      ...many(15, () => repliedIn(0.5, 3)),
      ...many(5, () => applied(0.5)),
      ...many(3, () => history([["submitted", 5]], { source: null, fitBand: null })),
    ];
    const m = pipelineMetrics(hs);
    expect([
      m.responseBy.source.map((g) => [g.key, g.rate.k, g.rate.n, g.rate.rate]),
      m.responseBy.band.map((g) => [g.key, g.rate.n, g.rate.enough]),
      m.responseBy.timeToApply.map((g) => [g.key, g.rate.n]),
    ]).toEqual([
      [
        ["greenhouse", 15, 20, 0.75],
        ["other", 0, 3, null],
      ],
      [
        ["queue", 20, true],
        ["unscored", 3, false],
      ],
      [
        ["under_1d", 20],
        ["over_3d", 3],
      ],
    ]);
  });

  it("is empty but well-formed with no applications", () => {
    const m = pipelineMetrics([]);
    expect([m.funnel.map((f) => f.count), m.timeInStage.toApply, m.responseBy.source]).toEqual([
      [0, 0, 0, 0, 0],
      { days: null, n: 0 },
      [],
    ]);
  });
});

describe("timeToApplyBucket", () => {
  it("buckets by days from posting, and says unknown without a posting time", () => {
    expect([
      timeToApplyBucket(day(0), day(0.9)),
      timeToApplyBucket(day(0), day(3)),
      timeToApplyBucket(day(0), day(3.1)),
      timeToApplyBucket(null, day(1)),
    ]).toEqual(["under_1d", "1_3d", "over_3d", "unknown"]);
  });
});

// "Your results" (NS-414). T0 is a Sunday, so day(1) is a Monday: the week runs from day(8).
describe("weekStartIn", () => {
  it("gives Monday's date and the instant its midnight starts in the zone", () => {
    expect(weekStartIn(new Date("2026-11-11T12:00:00Z"), "America/New_York")).toEqual({
      since: "2026-11-09",
      startMs: Date.parse("2026-11-09T05:00:00Z"),
    });
  });

  it("reads a Sunday night in Tokyo as the next week already", () => {
    // 2026-11-15T16:00Z is Monday 01:00 in Tokyo.
    expect(weekStartIn(new Date("2026-11-15T16:00:00Z"), "Asia/Tokyo")).toEqual({
      since: "2026-11-16",
      startMs: Date.parse("2026-11-15T15:00:00Z"),
    });
  });

  it("counts a clock change between Monday and now", () => {
    // New York moved off daylight time on Sunday 2026-11-01; Monday 2026-10-26 began at 04:00 UTC.
    expect(weekStartIn(new Date("2026-11-01T12:00:00Z"), "America/New_York")).toEqual({
      since: "2026-10-26",
      startMs: Date.parse("2026-10-26T04:00:00Z"),
    });
  });

  it("falls back to UTC for a zone it doesn't know", () => {
    expect(weekStartIn(new Date("2026-11-11T12:00:00Z"), "Not/AZone")).toEqual({
      since: "2026-11-09",
      startMs: Date.parse("2026-11-09T00:00:00Z"),
    });
  });
});

describe("results", () => {
  const now = day(10);

  it("counts this week's applications, those Northstar sent and those a rule sent", () => {
    const r = results(
      [
        history([["submitted", 9]], { submittedVia: "auto" }),
        history([["submitted", 8]], { submittedVia: "approved" }),
        history([["submitted", 9]], { submittedVia: "handoff" }),
        // Sent before Monday: not this week.
        history([["submitted", 7]], { submittedVia: "auto" }),
        // Never sent.
        history([["queued", 9]]),
      ],
      now,
    );
    expect(r.week).toEqual({ since: "2026-11-09", sent: 3, byNorthstar: 2, auto: 1 });
  });

  it("starts the week at Monday midnight where Paul lives, not in UTC", () => {
    // In New York Monday 2026-11-09 starts at 05:00 UTC: 02:00 UTC is still Sunday evening there.
    const r = results(
      [
        history([["submitted", 8 + 2 / 24]], { submittedVia: "auto" }),
        history([["submitted", 8 + 6 / 24]], { submittedVia: "auto" }),
      ],
      now,
      "America/New_York",
    );
    expect(r.week).toEqual({ since: "2026-11-09", sent: 1, byNorthstar: 1, auto: 1 });
  });

  it("estimates time saved only for applications Northstar sent, at the fixed figure", () => {
    const r = results(
      [
        history([["submitted", 2]], { submittedVia: "auto" }),
        history([["submitted", 9]], { submittedVia: "approved" }),
        history([["submitted", 9]], { submittedVia: "by_hand" }),
        history([["submitted", 9]]),
      ],
      now,
    );
    expect(r.saved).toEqual({
      applications: 2,
      minutes: 2 * MINUTES_PER_APPLICATION,
      perApplication: MINUTES_PER_APPLICATION,
    });
  });

  it("gives reply and interview rates by job site, with too few yet below the sample size", () => {
    const sent = [
      ...Array.from({ length: 10 }, () => repliedIn(1, 3, "in_process")),
      ...Array.from({ length: 10 }, () => applied(1)),
      repliedIn(1, 2, "rejected"),
    ].map((h) => ({ ...h, source: "lever" }));
    const r = results([...sent, history([["submitted", 1]], { source: null })], now);
    const lever = r.bySource.find((g) => g.key === "lever");
    expect(lever?.replies).toMatchObject({ k: 11, n: 21, enough: true });
    expect(lever?.interviews).toMatchObject({ k: 10, n: 21, enough: true });
    expect(r.bySource.find((g) => g.key === "other")?.replies).toMatchObject({
      k: 0,
      n: 1,
      enough: false,
      rate: null,
    });
  });

  it("gives rates by resume in a fixed order and leaves out applications with no package", () => {
    const r = results(
      [
        repliedIn(1, 3, "offer"),
        { ...applied(1), variant: "edited" as const },
        { ...repliedIn(1, 2), variant: "reworded" as const },
        { ...applied(1), variant: "tailored" as const },
      ],
      now,
    );
    expect(r.byVariant.map((g) => [g.key, g.replies.k, g.replies.n, g.interviews.k])).toEqual([
      ["tailored", 0, 1, 0],
      ["reworded", 1, 1, 0],
      ["edited", 0, 1, 0],
    ]);
  });

  it("counts an offer as an interview, and a reply before the application went out not at all", () => {
    const r = results(
      [
        history([
          ["submitted", 1],
          ["offer", 4],
        ]),
        history([
          ["in_process", 0],
          ["submitted", 1],
        ]),
      ],
      now,
    );
    expect(r.bySource[0]?.interviews).toMatchObject({ k: 1, n: 2 });
    expect(r.bySource[0]?.replies).toMatchObject({ k: 1, n: 2 });
  });
});
