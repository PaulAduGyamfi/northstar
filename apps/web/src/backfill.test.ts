import { describe, expect, it } from "vitest";
import { type BackfillView, isMoving, phaseLines, readyLine, refusedWords } from "./backfill";

// "Read your past job emails" (NS-510): every state in words, counts only.

const COUNTS = {
  listed: 40,
  notJob: 28,
  ruleClassified: 10,
  modelClassified: 2,
  review: 1,
  deferred: 0,
  verificationSkipped: 0,
  costUsd: 0.03,
};

const view = (v: Partial<BackfillView>): BackfillView => ({
  ready: "ok",
  phase: "idle",
  estimate: null,
  counts: null,
  stop: null,
  ...v,
});

describe("backfill words", () => {
  it("shows the estimate and what it would cost before anything is sorted", () => {
    const lines = phaseLines(
      view({
        phase: "waiting",
        estimate: { jobEmails: 12, byRules: 10, forModel: 2, deferred: 3, estimatedUsd: 0.04 },
      }),
    );
    expect(lines).toEqual([
      "Found 12 job emails. 10 can be sorted for free.",
      "2 need Claude to read them, for about $0.04.",
      "3 more wait for another run.",
    ]);
  });

  it("sums up a finished run in counts", () => {
    expect(phaseLines(view({ phase: "finished", counts: COUNTS }))).toEqual([
      "Done. Sorted 12 job emails: 10 for free and 2 by Claude.",
      "1 couldn't be sorted and were set aside.",
      "It cost about $0.03.",
    ]);
  });

  it("says why a run stopped and that what it sorted is kept", () => {
    expect(phaseLines(view({ phase: "stopped", stop: "gmail", counts: COUNTS }))).toEqual([
      "It stopped because Gmail didn't answer. Try again later.",
      "12 job emails were sorted before it stopped, and kept.",
    ]);
  });

  it("names what to fix before a check, with the page that fixes it", () => {
    expect([readyLine("ok"), readyLine("not_connected")]).toEqual([
      null,
      { text: "Connect Gmail and Calendar first.", link: "/settings/google" },
    ]);
  });

  it("asks again only while counting or sorting", () => {
    expect(
      ["idle", "checking", "waiting", "running", "finished"].map((phase) =>
        isMoving(view({ phase: phase as BackfillView["phase"] })),
      ),
    ).toEqual([false, true, false, true, false]);
  });

  it("words a refused press without a code", () => {
    expect([
      refusedWords(409, "busy"),
      refusedWords(409, "broken"),
      refusedWords(401, undefined),
    ]).toEqual([
      "Northstar is already looking. Its progress shows here.",
      "Reconnect Gmail and Calendar first.",
      "Sign in again, then try once more.",
    ]);
  });
});
