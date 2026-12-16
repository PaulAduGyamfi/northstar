import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BYTES, safeFetch } from "./fetch.js";
import { postingFetch } from "./posting-fetch.js";

const host = "jobs.example.com";
const url = `https://${host}/jobs/123`;
const ip = "93.184.216.34";

function page(statusCode = 200, headers: Record<string, string> = { "content-type": "text/html" }) {
  return Object.assign(Readable.from([Buffer.from("<p>Job</p>")]), { statusCode, headers });
}

const { resolve4, resolve6, cancel, request } = vi.hoisted(() => ({
  resolve4: vi.fn<(host: string) => Promise<string[]>>(),
  resolve6: vi.fn<(host: string) => Promise<string[]>>(),
  cancel: vi.fn<() => void>(),
  request:
    vi.fn<
      (
        url: URL,
        options: RequestOptions,
        receive: (res: ReturnType<typeof page>) => void,
      ) => EventEmitter & { end(): void }
    >(),
}));
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = resolve4;
    resolve6 = resolve6;
    cancel = cancel;
  },
}));
vi.mock("node:https", () => ({ request }));

describe("postingFetch", () => {
  let controller: AbortController;
  let response: ReturnType<typeof page> | undefined;

  beforeEach(() => {
    vi.resetAllMocks();
    controller = new AbortController();
    resolve4.mockResolvedValue([ip]);
    resolve6.mockResolvedValue([]);
    response = page();
    request.mockImplementation((_url, options, receive) => {
      const req = new EventEmitter();
      return Object.assign(req, {
        end() {
          if (response) receive(response);
          else
            options.signal?.addEventListener("abort", () =>
              req.emit("error", options.signal?.reason),
            );
        },
      });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pins one checked address for one request while keeping the hostname for TLS", async () => {
    resolve4.mockResolvedValue([ip, "93.184.216.35"]);
    const deps = postingFetch(controller.signal);
    await expect(safeFetch(deps, url)).resolves.toEqual({
      url,
      status: 200,
      redirects: 0,
      contentType: "text/html",
      body: "<p>Job</p>",
    });
    const [target, options] = request.mock.calls[0] ?? [];
    expect(target?.href).toBe(url);
    expect(options).toMatchObject({ agent: false, family: 4, method: "GET" });
    const found = vi.fn();
    options?.lookup?.(host, { family: 4 }, found);
    expect(found).toHaveBeenCalledExactlyOnceWith(null, ip, 4);
    await expect(deps.fetch(url)).rejects.toMatchObject({ code: "invalid_link" });
    expect(resolve4).toHaveBeenCalledExactlyOnceWith(host);
    expect(resolve6).toHaveBeenCalledExactlyOnceWith(host);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("forwards no cookies, credentials or caller headers", async () => {
    const deps = postingFetch(controller.signal);
    await deps.resolve(host);
    await deps.fetch(url, {
      credentials: "include",
      headers: {
        authorization: "Bearer test-key",
        cookie: "session=test",
        referer: "https://example.com/",
      },
    });
    const options = request.mock.calls[0]?.[1];
    expect(options?.headers).toEqual({ accept: "text/html,application/json;q=0.9" });
    expect(options?.auth).toBeUndefined();
  });

  it.each([
    { v4: ["10.1.2.3"], v6: [] },
    { v4: [ip, "127.0.0.1"], v6: [] },
    { v4: [ip], v6: ["::1"] },
  ])("refuses the whole answer for $v4 and $v6", async ({ v4, v6 }) => {
    resolve4.mockResolvedValue(v4);
    resolve6.mockResolvedValue(v6);
    const deps = postingFetch(controller.signal);
    await expect(safeFetch(deps, url)).rejects.toMatchObject({ code: "private_address" });
    await expect(deps.fetch(url)).rejects.toMatchObject({ code: "invalid_link" });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([{ method: "POST" }, { method: "GET", body: "no" }])(
    "rejects $method with $body",
    async (init) => {
      const deps = postingFetch(controller.signal);
      await deps.resolve(host);
      await expect(deps.fetch(url, init)).rejects.toMatchObject({ code: "invalid_link" });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("discards redirects before safeFetch can follow them", async () => {
    response = page(302, { location: "https://example.com/jobs/123" });
    await expect(safeFetch(postingFetch(controller.signal), url)).resolves.toMatchObject({
      url,
      status: 302,
      body: "",
      redirects: 0,
    });
    expect(response.destroyed).toBe(true);
    expect(resolve4).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("closes a response whose declared size exceeds the posting limit", async () => {
    response = page(200, { "content-length": String(MAX_BYTES + 1) });
    await expect(safeFetch(postingFetch(controller.signal), url)).rejects.toMatchObject({
      code: "too_large",
    });
    expect(response.destroyed).toBe(true);
  });

  it("cancels the outstanding DNS lookup when the scan stops", async () => {
    resolve4.mockImplementation(
      () =>
        new Promise((_, reject) => {
          cancel.mockImplementation(() => reject(new Error("cancelled")));
        }),
    );
    const lookup = postingFetch(controller.signal).resolve(host);
    controller.abort();
    await expect(lookup).resolves.toEqual([]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["scan", "caller", "deadline"])(
    "aborts the open request on %s cancellation",
    async (source) => {
      const caller = new AbortController();
      const deadline = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
      response = undefined;
      const deps = postingFetch(controller.signal);
      await deps.resolve(host);
      const pending = deps.fetch(url, { signal: caller.signal });
      expect(timeout).toHaveBeenCalledWith(8000);
      const stop = source === "scan" ? controller : source === "caller" ? caller : deadline;
      stop.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    },
  );
});
