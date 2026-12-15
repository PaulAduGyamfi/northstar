import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_UNDONE, type AutoApprovedItem, autoLine, watchUndoClock } from "./auto-approved";

// Activity's "Going out by themselves" words (NS-416). Synthetic.
const item = (over: Partial<AutoApprovedItem> = {}): AutoApprovedItem => ({
  requestId: "r",
  decisionId: "d",
  byProfileRule: true,
  effectiveAt: "2026-12-10T12:02:00.000Z",
  jobTitle: "Backend Engineer",
  company: "Globex",
  ...over,
});

describe("autoLine", () => {
  it("says the built-in rule sent it from Paul's saved details", () => {
    expect(autoLine(item())).toBe(
      "Backend Engineer at Globex. Every answer came from your saved details.",
    );
  });

  it("says Paul's own rule sent it, never the rule's name", () => {
    expect(autoLine(item({ byProfileRule: false }))).toBe(
      "Backend Engineer at Globex. It meets your own rule.",
    );
  });

  it("names the job by what is known when the company isn't", () => {
    expect(autoLine(item({ company: null }))).toBe(
      "Backend Engineer. Every answer came from your saved details.",
    );
  });

  it("still says something when neither is known", () => {
    expect(autoLine(item({ jobTitle: null, company: null }))).toBe(
      "An application. Every answer came from your saved details.",
    );
  });
});

describe("AUTO_UNDONE", () => {
  it("says where the stopped application waits", () => {
    expect(AUTO_UNDONE).toBe("Stopped. It now waits for you under To approve.");
  });
});

describe("Activity's undo countdown", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("needs no clock when there is nothing to undo", () => {
    vi.useFakeTimers();
    watchUndoClock(false, vi.fn());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sleeps in a hidden tab, catches up on return and cleans up after the last undo", () => {
    vi.useFakeTimers();
    const tab = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", tab);
    const tick = vi.fn();
    const stop = watchUndoClock(true, tick);
    vi.advanceTimersByTime(1000);
    expect(tick).toHaveBeenCalledTimes(1);
    tab.hidden = true;
    tab.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    tab.hidden = false;
    tab.dispatchEvent(new Event("visibilitychange"));
    expect(tick).toHaveBeenLastCalledWith(Date.now());
    expect(vi.getTimerCount()).toBe(1);
    stop?.();
    tab.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
  });
});
