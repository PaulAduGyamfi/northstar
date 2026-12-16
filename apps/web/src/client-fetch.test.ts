import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch, CLIENT_TIMEOUT_MS, isTimeout } from "./client-fetch";

// The web app's browser calls (NS-176, RES-005). A fake fetch; no network.
const hanging = ((_: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.throwIfAborted();
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  })) as unknown as typeof fetch;

afterEach(() => {
  vi.useRealTimers();
});

describe("apiFetch", () => {
  it("passes the request through with its init", async () => {
    const seen: [string, RequestInit | undefined][] = [];
    const fake = (async (path: string, init?: RequestInit) => {
      seen.push([path, init]);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const res = await apiFetch("/api/feed", { method: "POST" }, fake);
    expect([res.status, seen[0]?.[0], seen[0]?.[1]?.method]).toEqual([200, "/api/feed", "POST"]);
  });

  it("aborts a request that hangs past CLIENT_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    const call = apiFetch("/api/feed", {}, hanging);
    const result = call.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(CLIENT_TIMEOUT_MS);
    expect(isTimeout(await result)).toBe(true);
  });

  it("cancels a superseded search immediately and clears its timeout", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const result = apiFetch("/api/jobs?q=s", { signal: caller.signal }, hanging).catch(
      (e: unknown) => e,
    );
    caller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(await result).toBe(caller.signal.reason);
  });

  it("still times out a cancellable search without aborting the caller", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const result = apiFetch("/api/jobs?q=stripe", { signal: caller.signal }, hanging).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(CLIENT_TIMEOUT_MS);
    expect(isTimeout(await result)).toBe(true);
    expect(caller.signal.aborted).toBe(false);
  });

  it("waits for a caller's longer limit before giving up", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const hanging = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(init.signal?.reason);
        });
      })) as unknown as typeof fetch;
    const result = apiFetch("/api/profile/resume", {}, hanging, 60_000).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(CLIENT_TIMEOUT_MS);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000 - CLIENT_TIMEOUT_MS);
    expect(isTimeout(await result)).toBe(true);
  });

  it("tells a timeout from any other failure", () => {
    expect([
      isTimeout(new DOMException("timed out", "TimeoutError")),
      isTimeout(new TypeError("Failed to fetch")),
    ]).toEqual([true, false]);
  });
});
