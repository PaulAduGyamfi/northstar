import { describe, expect, it } from "vitest";
import { type CheckTimeBody, checkLine, checkRows, checkWindowLine } from "./check-time";
import { sentencesOf, tooHard } from "./readability";

// NS-602 slice 2: "Checks you passed yourself" in words, never a raw number with a unit code.

const few = { n: 3, enough: false, p50Minutes: null, p90Minutes: null };
const BODY: CheckTimeBody = {
  windowDays: 30,
  minSample: 20,
  closed: { n: 24, enough: true, p50Minutes: 4, p90Minutes: 95 },
  sent: few,
  open: 1,
};

describe("checkLine", () => {
  it("says the usual time and nine in ten in words once there are enough", () => {
    expect(checkLine(BODY.closed, "done")).toBe(
      "Usually about 4 minutes. Nine in ten took about 1.6 hours or less. (24 checks)",
    );
  });

  it("says too few yet below the minimum, never a time", () => {
    expect(checkLine(few, "sent")).toBe("3 checks, too few yet to say how long it usually takes.");
  });

  it("says none yet when there are none", () => {
    expect(checkLine({ n: 0, enough: false, p50Minutes: null, p90Minutes: null }, "done")).toBe(
      "None done yet.",
    );
  });
});

describe("the section's lines", () => {
  it("lists every ended check, then those that went out", () => {
    expect(checkRows(BODY).map((r) => r.name)).toEqual(["From the stop to done", "Of those, sent"]);
  });

  it("says how many checks wait for Paul now", () => {
    expect([
      checkWindowLine(BODY),
      checkWindowLine({ ...BODY, open: 0 }),
      checkWindowLine({ ...BODY, open: 2 }),
    ]).toEqual([
      "The last 30 days. 1 check is waiting for you now.",
      "The last 30 days. None is waiting for you now.",
      "The last 30 days. 2 checks are waiting for you now.",
    ]);
  });

  it("reads simply, every line", () => {
    const lines = [
      ...checkRows(BODY).flatMap((r) => [r.name, r.line]),
      checkWindowLine(BODY),
      checkLine(few, "sent"),
    ];
    const hard = lines.flatMap(sentencesOf).filter((sentence) => tooHard(sentence) !== null);
    expect(hard).toEqual([]);
  });
});
