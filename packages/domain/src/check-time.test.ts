import { describe, expect, it } from "vitest";
import { type CheckStopRow, checkTimeSummary } from "./check-time.js";
import { MIN_SAMPLE } from "./pipeline-metrics.js";

// NS-602 slice 2: how long a person's check takes, from stored times only.

const T0 = new Date("2026-12-20T12:00:00Z");
const after = (min: number) => new Date(T0.getTime() + min * 60_000);
const closed = (min: number, outcome = "submitted"): CheckStopRow => ({
  reason: "captcha",
  openedAt: T0,
  closedAt: after(min),
  outcome,
});

describe("checkTimeSummary", () => {
  it("gives only the count below the minimum sample", () => {
    expect(checkTimeSummary([closed(3), closed(5)]).closed).toEqual({
      n: 2,
      enough: false,
      p50Minutes: null,
      p90Minutes: null,
    });
  });

  it("gives the usual time and nine in ten in whole minutes once there are enough", () => {
    const rows = Array.from({ length: MIN_SAMPLE }, (_, i) => closed(i + 1));
    expect(checkTimeSummary(rows).closed).toEqual({
      n: MIN_SAMPLE,
      enough: true,
      p50Minutes: 10,
      p90Minutes: 18,
    });
  });

  it("counts as sent only a card closed as submitted or by a checked receipt", () => {
    const summary = checkTimeSummary([
      closed(2, "submitted"),
      closed(4, "mail_confirmed"),
      closed(6, "gave_up"),
      closed(8, "retry"),
      closed(9, "retry_not_sent"),
      closed(10, "account_ready"),
    ]);
    expect([summary.closed.n, summary.sent.n]).toEqual([6, 2]);
  });

  it("counts open cards apart, and leaves out a close before its opening", () => {
    const summary = checkTimeSummary([
      { reason: "mfa", openedAt: T0, closedAt: null, outcome: null },
      { reason: "login", openedAt: T0, closedAt: after(-5), outcome: "submitted" },
      closed(3),
    ]);
    expect([summary.open, summary.closed.n, summary.sent.n]).toEqual([1, 1, 1]);
  });
});
