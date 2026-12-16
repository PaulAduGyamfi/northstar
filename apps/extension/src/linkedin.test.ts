import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyDestination } from "./capture.js";
import { canStartCheck, resolveLinks } from "./linkedin.js";
import { readCompanyAction } from "./linkedin-posting.js";
import { checkSettings } from "./settings.js";

const scanId = "ab28d7ad-c2cb-48f3-a088-a02c1dc2d403";
const origin = "http://northstar.localhost:3100";
const sender = {
  origin,
  url: `${origin}/jobs`,
  id: "test",
  frameId: 0,
  tab: { id: 1, active: true },
};
const settings = { apiOrigin: "http://127.0.0.1:8787", token: "test-key" };
const read = async () => checkSettings(settings);
const first = "https://www.linkedin.com/jobs/view/123/";
const next = { state: "next", postingId: "123" };
const employer = "https://jobs.example.com/en_US/careers/JobDetail?jobId=456&source=SN_LinkedIn";
const redirect = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(employer)}&amp;urlhash=test`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { runtime: { id: "test" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Northstar's Check now bridge", () => {
  it("accepts only an extension message from the local top-level Activity or Jobs page with a scan ID", () => {
    expect(canStartCheck(sender, scanId)).toBe(true);
    const tab = { ...sender.tab, url: sender.url };
    expect(canStartCheck({ ...sender, url: `${origin}/pipeline`, tab }, scanId)).toBe(true);
    for (const hostname of ["localhost", "127.0.0.1"]) {
      const origin = `http://${hostname}:3100`;
      expect(canStartCheck({ ...sender, origin, url: `${origin}/` }, scanId)).toBe(true);
    }
    for (const change of [
      { id: "other" },
      { frameId: 2 },
      { tab: undefined },
      { tab: { ...tab, url: `${origin}/inbox` } },
      { tab: { ...tab, url: "https://example.com/jobs" } },
      { origin: "https://example.com" },
      { url: `${origin}/inbox` },
      { url: "http://northstar.localhost.example.com:3100/jobs" },
      { url: "http://northstar.localhost:3101/jobs" },
    ]) {
      expect(canStartCheck({ ...sender, ...change }, scanId)).toBe(false);
    }
    expect(canStartCheck(sender, first)).toBe(false);
    expect(canStartCheck(sender, { scanId, postingId: "1" })).toBe(false);
  });

  it("requires a recent trusted button click, relays once and ignores extra page data", async () => {
    class Target {
      closest(selector: string) {
        return selector === "button[data-northstar-check-now]";
      }
    }
    const win = {};
    const onMessage = vi.fn();
    const postMessage = vi.fn();
    const connect = vi.fn(() => ({
      onMessage: { addListener: onMessage },
      onDisconnect: { addListener: vi.fn() },
      postMessage,
    }));
    const handlers = new Map<string, (event: object) => void>();
    vi.stubGlobal("chrome", { runtime: { connect } });
    vi.stubGlobal("window", Object.assign(win, { top: win }));
    vi.stubGlobal("location", new URL(sender.url));
    vi.stubGlobal("Element", Target);
    vi.stubGlobal("document", { addEventListener: handlers.set.bind(handlers) });
    await import("./northstar-content.js");
    const click = (isTrusted: boolean) =>
      handlers.get("click")?.({ isTrusted, target: new Target() });
    const dispatch = () =>
      handlers.get("ns:resolve-linkedin-background")?.({ detail: scanId, url: first });
    dispatch();
    click(false);
    dispatch();
    click(true);
    await vi.advanceTimersByTimeAsync(10_001);
    dispatch();
    expect(connect).not.toHaveBeenCalled();
    click(true);
    dispatch();
    dispatch();
    expect(connect.mock.calls).toEqual([[{ name: scanId }]]);
    const querySelector = vi.fn().mockReturnValue(null);
    const anchor = (hidden: boolean) => ({
      closest: () => (hidden ? {} : null),
      getAttribute: () => redirect,
    });
    const querySelectorAll = vi.fn((selector: string) =>
      selector.includes("Apply on company website") ? [anchor(false), anchor(true)] : [],
    );
    const template = { content: { querySelector, querySelectorAll } };
    Object.assign(document, {
      implementation: { createHTMLDocument: () => ({ createElement: () => template }) },
    });
    const parse = onMessage.mock.calls[0]?.[0];
    parse({ id: "123", html: "<html>" });
    expect(postMessage).toHaveBeenCalledWith({ links: [redirect] });
    expect(querySelectorAll).toHaveBeenCalledWith(
      'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
    );
    querySelectorAll.mockClear();
    querySelector.mockReturnValue({});
    parse({ id: "123", html: "<html>" });
    expect(postMessage).toHaveBeenLastCalledWith(null);
    expect(querySelectorAll).not.toHaveBeenCalled();
  });
});

describe("company link reader", () => {
  it("retains job routes in employer fragments but removes ordinary anchors", () => {
    const base = "https://jobs.example.com/";
    for (const route of ["#/jobs/123", "#!/careers/23?source=other"]) {
      const wrapped = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(base + route)}`;
      expect(companyDestination([wrapped])).toBe(base + route);
    }
    expect(companyDestination([`${base}#tracking`])).toBe(base);
  });

  it("reads only visible company Apply links in the expected document", () => {
    vi.stubGlobal("location", new URL(first));
    vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] });
    const querySelectorAll = vi
      .fn()
      .mockReturnValueOnce([])
      .mockReturnValueOnce([
        { href: redirect, checkVisibility: () => true, closest: () => null },
        { href: "https://other.example.com", checkVisibility: () => false },
      ])
      .mockReturnValue([]);
    vi.stubGlobal("document", { querySelectorAll });
    expect(readCompanyAction(`${first}other`, "123")).toBe("stop");
    expect(readCompanyAction(first, "123")).toEqual({ hrefs: [redirect] });
    expect(querySelectorAll).toHaveBeenCalledWith(
      'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
    );
  });

  it("stops on sign-in, verification and rate limits", () => {
    vi.stubGlobal("location", new URL(first));
    const nav = { responseStatus: 429 };
    vi.stubGlobal("performance", { getEntriesByType: () => [nav] });
    expect(readCompanyAction(first, "123")).toBe("stop");
    nav.responseStatus = 410;
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    expect(readCompanyAction(first, "123")).toBe("missing");
    vi.stubGlobal("document", { querySelectorAll: () => [{ checkVisibility: () => true }] });
    expect(readCompanyAction(first, "123")).toBe("stop");
    nav.responseStatus = 200;
    expect(readCompanyAction(first, "123")).toBe("stop");
  });
});

// Synthetic server and isolated parser. Any browser interaction fails the test.
function session(...steps: unknown[]) {
  const requests: unknown[] = [];
  const times: number[] = [];
  const navigate = vi.fn();
  vi.stubGlobal("chrome", {
    tabs: { create: navigate, get: navigate, update: navigate, remove: navigate },
    windows: { create: navigate },
    scripting: { executeScript: navigate },
  });
  const get = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response("<html>", { headers: { "content-type": "text/html" } }),
  );
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET") {
      times.push(Date.now());
      return get(url, init);
    }
    requests.push(JSON.parse(String(init.body)));
    return Response.json(steps.shift() ?? { state: "done" });
  });
  vi.stubGlobal("fetch", fetch);
  let answer: (message: unknown) => void;
  let cancel: () => void;
  const parse = vi.fn<(message: unknown) => unknown>(() => ({ links: [employer] }));
  const port = {
    name: scanId,
    onDisconnect: {
      addListener(fn: () => void) {
        cancel = fn;
      },
    },
    onMessage: {
      addListener(fn: (message: unknown) => void) {
        answer = fn;
      },
    },
    postMessage(message: unknown) {
      answer(parse(message));
    },
    disconnect() {
      cancel();
    },
  };
  async function finish(settings = read) {
    const run = resolveLinks(port, settings);
    await vi.runAllTimersAsync();
    await run;
    expect(navigate).not.toHaveBeenCalled();
  }
  return { port, finish, get, parse, fetch, requests, times };
}

describe("extension-driven company links", () => {
  it("includes posting details only with an unambiguous employer link", async () => {
    const s = session(next, { state: "next", postingId: "789" });
    const details = { title: "Engineer", description: "Build apps." };
    s.parse
      .mockReturnValueOnce({ canonical: first, links: [redirect], details })
      .mockReturnValueOnce({ links: [employer, "https://other.example.com/jobs/1"], details });
    await s.finish();
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: employer, details } },
      { scanId, result: { postingId: "789", url: null } },
    ]);
  });

  it("sends a description without an action only for the precise ID already linked on the server", async () => {
    const s = session(
      { ...next, hasCompanyLink: true },
      { state: "next", postingId: "456" },
      { state: "next", postingId: "789", hasCompanyLink: "true" },
    );
    const details = { description: "Build apps." };
    s.parse.mockReturnValue({ links: [], details });
    await s.finish();
    expect(s.parse.mock.calls).toEqual([
      [{ html: "<html>", id: "123", hasCompanyLink: true }],
      [{ html: "<html>", id: "456", hasCompanyLink: false }],
      [{ html: "<html>", id: "789", hasCompanyLink: false }],
    ]);
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: null, details } },
      { scanId, result: { postingId: "456", url: null } },
      { scanId, result: { postingId: "789", url: null } },
    ]);
  });

  it("never reuses a saved link when actions conflict, fail validation or point at a different job", async () => {
    const s = session(
      { ...next, hasCompanyLink: true },
      { state: "next", postingId: "456", hasCompanyLink: true },
      { state: "next", postingId: "789", hasCompanyLink: true },
    );
    const details = { description: "Another role." };
    s.parse
      .mockReturnValueOnce({ links: [employer, "https://other.example.com/jobs/1"], details })
      .mockReturnValueOnce({ links: ["http://localhost"], details })
      .mockReturnValueOnce({ links: [], canonical: first, details });
    await s.finish();
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: null } },
      { scanId, result: { postingId: "456", url: null } },
      { scanId, stop: true },
    ]);
  });

  it("returns only clean links without opening tabs, windows or injecting scripts", async () => {
    const s = session(
      { state: "wait" },
      next,
      { state: "next", postingId: "789" },
      { state: "next", postingId: "790" },
    );
    s.parse
      .mockReturnValueOnce({ canonical: first, links: [redirect, employer] })
      .mockReturnValueOnce({ links: [employer, "https://other.example.com/jobs/1"] })
      .mockReturnValueOnce({ links: [] });
    const ongoing = s.finish();
    await resolveLinks(s.port, read);
    await ongoing;
    expect(s.requests).toEqual([
      { scanId },
      { scanId },
      { scanId, result: { postingId: "123", url: employer } },
      { scanId, result: { postingId: "789", url: null } },
      { scanId, result: { postingId: "790", url: null } },
    ]);
    expect(s.fetch).toHaveBeenCalledWith(
      `${settings.apiOrigin}/jobs/linkedin/resolve`,
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        signal: expect.any(AbortSignal),
        headers: { "content-type": "application/json", authorization: "Bearer test-key" },
      }),
    );

    expect(s.get.mock.calls.map(([url]) => url)).toEqual([
      first,
      "https://www.linkedin.com/jobs/view/789/",
      "https://www.linkedin.com/jobs/view/790/",
    ]);
    for (const [, init] of s.get.mock.calls)
      expect(init).toEqual({
        method: "GET",
        credentials: "include",
        redirect: "manual",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      });
    expect(Number(s.times[1]) - Number(s.times[0])).toBeGreaterThanOrEqual(2500);
  });

  it.each([0, "123/../45", "012", "123?tracking=1", "https://example.com/1"])(
    "never fetches %s",
    async (postingId) => {
      const s = session({ state: "next", postingId });
      await s.finish();
      expect(s.get).not.toHaveBeenCalled();
    },
  );

  it.each([404, 410])("continues past expired responses (%s)", async (status) => {
    const s = session(next, { state: "next", postingId: "789" });
    s.get.mockResolvedValueOnce(new Response(null, { status }));
    await s.finish();
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: null } },
      { scanId, result: { postingId: "789", url: employer } },
    ]);
  });

  it.each([302, 401, 403, 429, 500, 999])(
    "stops without parsing a redirect or blocked response (%s)",
    async (status) => {
      const s = session(next);
      s.get.mockResolvedValueOnce(
        status === 999 ? Response.error() : new Response(null, { status }),
      );
      await s.finish();
      expect(s.parse).not.toHaveBeenCalled();
      expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
    },
  );

  it.each([
    null,
    "/jobs/",
    "/jobs/search/",
    "/jobs/collections/recommended/?currentJobId=42",
    "/jobs/view/different-role-42/",
    "https://www.linkedin.com/login",
    "https://www.linkedin.com/checkpoint/challenge",
    `${first}?currentJobId=42`,
    "https://www.linkedin.com.example.com/jobs/view/123/",
  ])("rejects challenges and mismatched canonical URLs (%s)", async (canonical) => {
    const s = session(next);
    s.parse.mockReturnValueOnce(canonical ? { canonical, links: [employer] } : null);
    await s.finish();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it("aborts a request on disconnect and never starts the next lookup", async () => {
    const s = session(next, { state: "next", postingId: "456" });
    s.get.mockImplementationOnce(async (_, init) => {
      s.port.disconnect();
      init.signal?.throwIfAborted();
      return Response.error();
    });
    await s.finish();
    expect(s.get.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(s.get).toHaveBeenCalledTimes(1);
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it("stops on timeout", async () => {
    const s = session(next);
    s.get.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
    await s.finish();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it("does not send a result to a different local installation when options change", async () => {
    const s = session(next);
    const readSettings = vi
      .fn(read)
      .mockResolvedValueOnce(checkSettings({ ...settings, apiOrigin: "http://127.0.0.1:8999" }));
    await s.finish(readSettings);
    expect(s.requests).toEqual([{ scanId }]);
  });

  it("does not revisit an ID if a response repeats it", async () => {
    const s = session(next, next);
    await s.finish();
    expect(s.get).toHaveBeenCalledTimes(1);
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: employer } },
      { scanId, stop: true },
    ]);
  });
});
