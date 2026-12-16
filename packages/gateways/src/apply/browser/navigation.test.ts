import { describe, expect, it, vi } from "vitest";
import { openPosting, PostingUnavailable } from "./navigation.js";

const url = "https://careers.example.com/jobs/42";
const response = (status: number, headers: Record<string, string> = {}) => ({
  status: () => status,
  headers: () => headers,
});
const transient = Object.assign(new Error("navigation timeout"), { name: "TimeoutError" });
const closed = new Error("closed");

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
    await openPosting({ goto, waitForTimeout }, url, 60_000, () => {});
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
        openPosting({ goto, waitForTimeout: vi.fn() }, url, 60_000, () => {}),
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
        openPosting({ goto, waitForTimeout: vi.fn() }, url, 60_000, () => {}),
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
  it("checks cancellation again after backoff", async () => {
    let active = true;
    const goto = vi.fn().mockRejectedValue(transient);
    await expect(
      openPosting(
        {
          goto,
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
