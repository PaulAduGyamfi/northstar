import { describe, expect, it } from "vitest";
import {
  approvalRows,
  hoursWords,
  stageRows,
  statLine,
  type TimeToApplyBody,
  ttaSkippedLine,
  waitingLine,
} from "./time-to-apply";

// "Time to apply" in plain words (NS-568).
const none = { n: 0, enough: false, p50Hours: null, p90Hours: null };
const body: TimeToApplyBody = {
  windowDays: 30,
  minSample: 20,
  skipped: 0,
  stages: [
    { stage: "detect", stat: { n: 20, enough: true, p50Hours: 2, p90Hours: 9.5 } },
    { stage: "approval", stat: none },
    { stage: "something_new", stat: none },
    { stage: "total", stat: { n: 3, enough: false, p50Hours: null, p90Hours: null } },
  ],
  approval: {
    all: { n: 23, enough: true, p50Hours: 12, p90Hours: 60 },
    byApprover: {
      paul: { n: 20, enough: true, p50Hours: 14, p90Hours: 60 },
      rule: { n: 3, enough: false, p50Hours: null, p90Hours: null },
    },
    waiting: { count: 2, oldestHours: 40 },
  },
};

describe("hoursWords", () => {
  it("says minutes under an hour, hours under two days and days after", () => {
    expect([
      hoursWords(0.001),
      hoursWords(0.5),
      hoursWords(0.995),
      hoursWords(12.34),
      hoursWords(60),
    ]).toEqual([
      "under a minute",
      "about 30 minutes",
      "about 1 hour",
      "about 12.3 hours",
      "about 2.5 days",
    ]);
  });
});

describe("statLine", () => {
  it("says too few yet below the minimum sample, never a time", () => {
    expect(statLine(body.approval.byApprover.rule, "approved by a rule")).toBe(
      "3 applications, too few yet to say how long it usually takes.",
    );
  });

  it("says none yet when nothing was measured", () => {
    expect(statLine(none, "approved")).toBe("None approved yet.");
  });
});

describe("approvalRows", () => {
  it("shows the wait for an OK on its own, yours apart from a rule's", () => {
    expect(approvalRows(body)).toEqual([
      {
        key: "all",
        name: "From ready to approved",
        line: "Usually about 12 hours. Nine in ten took about 2.5 days or less. (23 applications)",
      },
      {
        key: "paul",
        name: "Approved by you",
        line: "Usually about 14 hours. Nine in ten took about 2.5 days or less. (20 applications)",
      },
      {
        key: "rule",
        name: "Approved by a rule",
        line: "3 applications, too few yet to say how long it usually takes.",
      },
    ]);
  });
});

describe("waitingLine", () => {
  it("says how many wait for your OK and how long the oldest has waited", () => {
    expect(waitingLine(body)).toBe(
      "2 applications are ready and waiting for your OK. The oldest has waited about 40 hours.",
    );
  });

  it("says nothing waits when nothing does", () => {
    expect(
      waitingLine({
        ...body,
        approval: { ...body.approval, waiting: { count: 0, oldestHours: null } },
      }),
    ).toBe("Nothing is waiting for your OK.");
  });
});

describe("stageRows", () => {
  it("names the other stages and leaves out the approval and any unknown stage", () => {
    expect(stageRows(body).map((r) => r.key)).toEqual(["detect", "total"]);
  });
});

describe("ttaSkippedLine", () => {
  it("says nothing when every time added up, and counts the ones that didn't", () => {
    expect([ttaSkippedLine(body), ttaSkippedLine({ ...body, skipped: 1 })]).toEqual([
      null,
      "1 application had times out of order, so those times are left out.",
    ]);
  });
});
