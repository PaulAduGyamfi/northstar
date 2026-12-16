import { describe, expect, it, vi } from "vitest";
import { LOAD_SETTLE_MS, openPosting, PostingUnavailable, settle } from "./navigation.js";

const url = "https://careers.example.com/jobs/42";
const response = (status: number, headers: Record<string, string> = {}) => ({
  status: () => status,
  headers: () => headers,
});
const transient = Object.assign(new Error("navigation timeout"), { name: "TimeoutError" });
const closed = new Error("closed");
// `load` fired at once: the page is read exactly as before NS-460.
const waitForLoadState = async () => {};

describe("opening a public posting", () => {
  it.each([
    transient,
    new Error("net::ERR_CONNECTION_RESET"),
    response(502),
    response(503),
    response(504),
  ])("recovers once from transient failure %#", async (failure) => {
    const goto = vi.fn().mockResolvedValue(response(200));
    if (failure instanceof Error) goto.mockRejectedValueOnce(failure);
    else goto.mockResolvedValueOnce(failure);
    const waitForTimeout = vi.fn().mockResolvedValue(undefined);
    await openPosting({ goto, waitForTimeout, waitForLoadState }, url, 60_000, () => {});
    expect(goto).toHaveBeenCalledTimes(2);
    expect(goto.mock.calls.map(([to]) => to)).toEqual([url, url]);
    expect(goto.mock.calls[0]?.[1].timeout).toBeLessThanOrEqual(22_000);
    expect(waitForTimeout).toHaveBeenCalledTimes(1);
  });
  it.each([response(403), response(429), response(404)])(
    "never repeats a client error %#",
    async (result) => {
      const goto = vi.fn().mockResolvedValue(result);
      await expect(
        openPosting({ goto, waitForTimeout: vi.fn(), waitForLoadState }, url, 60_000, () => {}),
      ).rejects.toThrow();
      expect(goto).toHaveBeenCalledTimes(1);
    },
  );
  it("stops on policy refusal or Retry-After and bounds a sustained outage", async () => {
    for (const [failure, n] of [
      [new Error("net::ERR_BLOCKED_BY_CLIENT"), 1],
      [response(503, { "retry-after": "30" }), 1],
      [response(503), 2],
      [transient, 2],
    ] as const) {
      const goto =
        failure instanceof Error
          ? vi.fn().mockRejectedValue(failure)
          : vi.fn().mockResolvedValue(failure);
      await expect(
        openPosting({ goto, waitForTimeout: vi.fn(), waitForLoadState }, url, 60_000, () => {}),
      ).rejects.toThrow();
      expect(goto).toHaveBeenCalledTimes(n);
    }
  });
  it("preserves seconds or HTTP dates as bounded retry times", () => {
    const now = Date.now();
    expect(new PostingUnavailable("40").retryAt?.getTime()).toBeGreaterThanOrEqual(now + 40_000);
    const later = new Date(now + 60_000).toUTCString();
    expect(new PostingUnavailable(later).retryAt?.toUTCString()).toBe(later);
    expect(new PostingUnavailable("bad").retryAt).toBeNull();
  });
  it("opens a posting once its document is parsed, not when every resource has loaded", async () => {
    const goto = vi.fn().mockResolvedValue(response(200));
    await openPosting({ goto, waitForTimeout: vi.fn(), waitForLoadState }, url, 60_000, () => {});
    expect(goto.mock.calls.map(([, options]) => options.waitUntil)).toEqual(["domcontentloaded"]);
  });
  it("reads a page whose load never fires after the short settle, without reloading it", async () => {
    const goto = vi.fn().mockResolvedValue(response(200));
    const never = Object.assign(new Error("load timed out"), { name: "TimeoutError" });
    const waitForLoad = vi.fn().mockRejectedValue(never);
    await openPosting(
      { goto, waitForTimeout: vi.fn(), waitForLoadState: waitForLoad },
      url,
      60_000,
      () => {},
    );
    expect([goto.mock.calls.length, waitForLoad.mock.calls]).toEqual([
      1,
      [["load", { timeout: LOAD_SETTLE_MS }]],
    ]);
  });
  it("gives load only what is left of a short posting budget", async () => {
    const goto = vi.fn().mockResolvedValue(response(200));
    const waitForLoad = vi.fn().mockResolvedValue(undefined);
    await openPosting(
      { goto, waitForTimeout: vi.fn(), waitForLoadState: waitForLoad },
      url,
      5_000,
      () => {},
    );
    const timeout: number = waitForLoad.mock.calls[0]?.[1].timeout;
    expect([timeout > 0, timeout <= 5_000, timeout < LOAD_SETTLE_MS]).toEqual([true, true, true]);
  });
  it("never lets the settle outlast the posting's own budget", async () => {
    const waitForLoad = vi.fn().mockResolvedValue(undefined);
    await settle({ waitForLoadState: waitForLoad }, 2_500);
    expect(waitForLoad.mock.calls).toEqual([["load", { timeout: 2_500 }]]);
  });
  it("checks cancellation again after backoff", async () => {
    let active = true;
    const goto = vi.fn().mockRejectedValue(transient);
    await expect(
      openPosting(
        {
          goto,
          waitForLoadState,
          waitForTimeout: async () => {
            active = false;
          },
        },
        url,
        60_000,
        () => {
          if (!active) throw closed;
        },
      ),
    ).rejects.toBe(closed);
    expect(goto).toHaveBeenCalledTimes(1);
  });
});
