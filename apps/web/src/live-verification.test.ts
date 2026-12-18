import { afterEach, expect, it, vi } from "vitest";
import { remainingTime, verificationEnding, watchVerification } from "./live-verification";

it("counts down to expiry without displaying zero early or negative time", () => {
  expect([120000, 60001, 60000, 29999, 1, 0, -1000].map(remainingTime)).toEqual([
    "2:00",
    "1:01",
    "1:00",
    "0:30",
    "0:01",
    "0:00",
    "0:00",
  ]);
});

it("distinguishes a confirmed submission, a timeout, and an ambiguous close", () => {
  expect(verificationEnding("sent", true, false).title).toBe("Application sent");
  expect(verificationEnding("checking", true, false).title).toBe("Time ran out");
  expect(verificationEnding("checking", false, false).title).toBe("Checking your submission");
  expect(verificationEnding("unconfirmed", false, false).title).toBe("Submission unconfirmed");
});

it("names the job site that asked for the check", () => {
  expect(verificationEnding("challenge", false, false, "Lever").title).toBe(
    "Lever still showed a check",
  );
  expect(verificationEnding("challenge", false, false).title).toBe("Ashby still showed a check");
  expect(verificationEnding("checking", false, false, "Lever").detail).toContain("for Lever to");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function timeline(status: string, extra = {}) {
  return Response.json({
    application: {
      applicationId: "one",
      jobTitle: "Editor",
      company: "Example",
      status,
      ats: null,
      fitScore: null,
      fitBand: null,
      createdAt: "now",
      updatedAt: "now",
      ...extra,
    },
    items: [],
  });
}

it("keeps checking past 15 seconds and stops on the recorded submission", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(() => timeline("submitting"));
  vi.stubGlobal("fetch", fetch);
  const report = vi.fn();
  const close = watchVerification("one", report);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(report).not.toHaveBeenCalled();
  fetch.mockImplementation(() => timeline("submitted"));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(report.mock.calls).toEqual([["sent"]]);
  const calls = fetch.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetch).toHaveBeenCalledTimes(calls);
  close();
});

it.each([
  ["submitting", {}, "delayed"],
  ["confirmed", { applicationId: "different" }, "unavailable"],
  ["needs_human", { stop: { pressed: true, reason: "no_confirmation" } }, "unconfirmed"],
  [
    "needs_human",
    {
      stop: {
        pressed: true,
        reason: "no_confirmation",
        steps: [{ step: "submit", outcome: "validation_failed" }],
      },
    },
    "invalid",
  ],
  ["needs_human", { stop: { pressed: true, reason: "captcha" } }, "challenge"],
  ["withdrawn", {}, "withdrawn"],
] as const)("reports %s with %j as %s", async (status, extra, expected) => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", () => timeline(status, extra));
  const report = vi.fn();
  const close = watchVerification("one", report);
  await vi.advanceTimersByTimeAsync(65_000);
  expect(report.mock.calls).toEqual([[expected]]);
  expect(verificationEnding(expected, false, false).tone).toBe("neutral");
  close();
});

it("does not report a late result after the user closes the panel", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", () => timeline("confirmed"));
  const report = vi.fn();
  const close = watchVerification("one", report);
  close();
  await vi.advanceTimersByTimeAsync(65_000);
  expect(report).not.toHaveBeenCalled();
});
