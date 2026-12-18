import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgressBar } from "../app/progress-bar";
import { WORKING_WORD } from "./progress";
import { nextVisibleRefresh, pollWhileVisible, retryStatusRead } from "./visible-refresh";

// The bar you can see (NS-337), rendered without a browser. Its motion is CSS only, so what this
// checks is what every reader gets, motion or not: the value, the words and the spinner's presence.
const at = (step: string) => ({ step, needs: null });
const html = (step: string | null) =>
  renderToStaticMarkup(<ProgressBar progress={step === null ? null : at(step)} />);

describe("ProgressBar", () => {
  it("gives a screen reader its value and says the same in words", () => {
    const out = html("filling");
    expect([
      out.includes('role="progressbar"'),
      out.includes('aria-valuenow="50"'),
      out.includes('aria-valuetext="About 50% of the way"'),
      out.includes(">About 50% of the way<"),
      out.includes('data-at="50"'),
    ]).toEqual([true, true, true, true, true]);
  });

  it("shows the spinner and the working word only while Northstar is moving it", () => {
    const working = html("tailoring");
    const stopped = html("needs_you");
    expect([
      working.includes("progress-spinner"),
      working.includes(WORKING_WORD),
      working.includes("progress-working"),
      stopped.includes("progress-spinner"),
      stopped.includes(WORKING_WORD),
      stopped.includes("progress-working"),
    ]).toEqual([true, true, true, false, false, false]);
  });

  it("hides the spinner from screen readers, which read the words instead", () => {
    expect(html("sending")).toContain('<span class="progress-spinner" aria-hidden="true">');
  });

  it("draws nothing for a closed application or a step it can't read", () => {
    expect([html("closed"), html(null)]).toEqual(["", ""]);
  });
});

describe("live application refreshes", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function tab(hidden = false) {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden });
    vi.stubGlobal("document", page);
    return (visible: boolean) => {
      page.hidden = !visible;
      page.dispatchEvent(new Event("visibilitychange"));
    };
  }

  it("recovers from temporary outages and stops for missing applications or expired sessions", () => {
    expect(retryStatusRead({ kind: "unreachable" })).toBe(true);
    expect(retryStatusRead({ kind: "error", status: 503 })).toBe(true);
    expect(retryStatusRead({ kind: "error", status: 404 })).toBe(false);
    expect(retryStatusRead({ kind: "signed_out" })).toBe(false);
    expect(retryStatusRead({ kind: "ok", body: {} })).toBe(false);
  });

  it("keeps one five-second check through a full hour and stops when the page leaves", () => {
    const show = tab();
    const read = vi.fn();
    const stop = pollWhileVisible(read);
    vi.advanceTimersByTime(3_600_000);
    expect(read).toHaveBeenCalledTimes(720);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    show(false);
    show(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(read).toHaveBeenCalledTimes(720);
  });

  it("pauses when hidden and catches up once on return without replaying missed checks", () => {
    const show = tab();
    const read = vi.fn();
    const stop = pollWhileVisible(read);
    vi.advanceTimersByTime(4900);
    show(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3_600_000);
    expect(read).toHaveBeenCalledTimes(0);
    show(true);
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("only wakes a drawer that is still waiting for a read", () => {
    const show = tab(true);
    const read = vi.fn();
    const close = nextVisibleRefresh(read);
    expect(vi.getTimerCount()).toBe(0);
    close();
    show(true);
    expect(read).toHaveBeenCalledTimes(0);
    nextVisibleRefresh(read, 120_000);
    vi.advanceTimersByTime(119_999);
    expect(read).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    show(false);
    show(true);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
