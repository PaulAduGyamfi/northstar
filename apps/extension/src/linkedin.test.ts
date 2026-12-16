import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyDestination } from "./capture.js";
import { canStartCheck, readCompanyAction, resolveLinks } from "./linkedin.js";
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
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const handlers = new Map<string, (event: object) => void>();
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.stubGlobal("window", Object.assign(win, { top: win }));
    vi.stubGlobal("location", new URL(sender.url));
    vi.stubGlobal("Element", Target);
    vi.stubGlobal("document", { addEventListener: handlers.set.bind(handlers) });
    await import("./northstar-content.js");
    const click = (isTrusted: boolean) =>
      handlers.get("click")?.({ isTrusted, target: new Target() });
    const dispatch = () => handlers.get("ns:resolve-linkedin")?.({ detail: scanId, url: first });
    dispatch();
    click(false);
    dispatch();
    click(true);
    await vi.advanceTimersByTimeAsync(10_001);
    dispatch();
    expect(sendMessage).not.toHaveBeenCalled();
    click(true);
    dispatch();
    dispatch();
    expect(sendMessage.mock.calls).toEqual([[{ type: "linkedin_check", scanId }]]);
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

  it("checks a Jobs redirect only for visible challenges, never for another job's Apply links", () => {
    const target = "https://www.linkedin.com/jobs/";
    vi.stubGlobal("location", new URL(target));
    vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] });
    const querySelectorAll = vi
      .fn()
      .mockReturnValueOnce([])
      .mockReturnValue([{ checkVisibility: () => true }]);
    vi.stubGlobal("document", { querySelectorAll });
    expect(readCompanyAction(target, false)).toBe("missing");
    expect(readCompanyAction(target, false)).toBe("stop");
    expect(querySelectorAll.mock.calls).toHaveLength(2);
    for (const [selector] of querySelectorAll.mock.calls) expect(selector).not.toContain("Apply");
  });

  it("reads only visible company Apply links in the expected document", () => {
    vi.stubGlobal("location", new URL(first));
    vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] });
    const querySelectorAll = vi
      .fn()
      .mockReturnValueOnce([])
      .mockReturnValueOnce([
        { href: redirect, checkVisibility: () => true },
        { href: "https://other.example.com", checkVisibility: () => false },
      ]);
    vi.stubGlobal("document", { querySelectorAll });
    expect(readCompanyAction(`${first}other`)).toBe("stop");
    expect(readCompanyAction(first)).toEqual([redirect]);
    expect(querySelectorAll).toHaveBeenLastCalledWith(
      'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
    );
  });

  it("stops on sign-in, verification and rate limits", () => {
    vi.stubGlobal("location", new URL(first));
    const nav = { responseStatus: 429 };
    vi.stubGlobal("performance", { getEntriesByType: () => [nav] });
    expect(readCompanyAction(first)).toBe("stop");
    nav.responseStatus = 410;
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    expect(readCompanyAction(first)).toBe("missing");
    vi.stubGlobal("document", { querySelectorAll: () => [{ checkVisibility: () => true }] });
    expect(readCompanyAction(first)).toBe("stop");
    nav.responseStatus = 200;
    expect(readCompanyAction(first)).toBe("stop");
  });
});

// No browser, network or real credentials. The simulated server alone issues IDs.
function session(...steps: unknown[]) {
  const requests: unknown[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json(steps.shift() ?? { state: "done" });
  });
  const tab = { id: 2, url: first, active: false, status: "complete" };
  const times: number[] = [];
  const tabs = {
    create: vi.fn(async () => {
      times.push(Date.now());
      return tab;
    }),
    get: vi.fn(async () => tab),
    update: vi.fn(async (_id: number, { url }: { url: string }) => {
      times.push(Date.now());
      tab.url = url;
      return tab;
    }),
    remove: vi.fn(async () => {}),
    onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
  };
  const executeScript = vi.fn().mockResolvedValue([{ result: [redirect] }]);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("chrome", { tabs, scripting: { executeScript } });
  return { tab, tabs, fetch, executeScript, requests, times };
}

async function finish() {
  const check = resolveLinks(scanId, read);
  await vi.runAllTimersAsync();
  await check;
}

describe("extension-driven company links", () => {
  it("resolves an older and a newly imported ID, reuses the same tab and returns only clean links", async () => {
    const s = session(
      { state: "wait" },
      next,
      { state: "next", postingId: "789" },
      { state: "next", postingId: "790" },
    );
    s.executeScript
      .mockResolvedValueOnce([{ result: [] }])
      .mockResolvedValueOnce([{ result: [redirect, employer] }])
      .mockResolvedValueOnce([{ result: [employer, "https://other.example.com/jobs/1"] }])
      .mockResolvedValue([{ result: [] }]);
    const ongoing = finish();
    await resolveLinks(scanId, read); // a repeated click cannot start a parallel batch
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
    expect(s.tabs.create.mock.calls).toEqual([[{ active: false, url: first }]]);
    expect(s.executeScript).toHaveBeenCalledWith({
      target: { tabId: 2, frameIds: [0] },
      func: readCompanyAction,
      args: [first, true],
    });
    expect(s.tabs.update.mock.calls).toEqual([
      [2, { url: "https://www.linkedin.com/jobs/view/789/" }],
      [2, { url: "https://www.linkedin.com/jobs/view/790/" }],
    ]);
    expect(Number(s.times[1]) - Number(s.times[0])).toBeGreaterThanOrEqual(2500);
    expect(s.tabs.remove.mock.calls).toEqual([[2]]);
  });

  it.each([0, "123/../45", "012", "123?tracking=1", "https://example.com/1"])(
    "never navigates to %s",
    async (postingId) => {
      const s = session({ state: "next", postingId });
      await finish();
      expect(s.tabs.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/jobs/",
    "/jobs/search/",
    "/jobs/collections/recommended/?currentJobId=42",
    "/jobs/view/different-role-42/",
  ])(
    "skips a stale posting redirected to %s, then resolves the next ID in the same tab",
    async (path) => {
      const s = session(next, { state: "next", postingId: "789" });
      s.tab.url = `https://www.linkedin.com${path}`;
      await finish();
      expect(s.requests).toEqual([
        { scanId },
        { scanId, result: { postingId: "123", url: null } },
        { scanId, result: { postingId: "789", url: employer } },
      ]);
      expect(s.executeScript.mock.calls[0]?.[0].args).toEqual([
        `https://www.linkedin.com${path}`,
        false,
      ]);
      expect(s.tabs.update.mock.calls).toEqual([
        [2, { url: "https://www.linkedin.com/jobs/view/789/" }],
      ]);
    },
  );

  it("stops the batch if the generic Jobs page presents a challenge", async () => {
    const s = session(next);
    s.tab.url = "https://www.linkedin.com/jobs/";
    s.executeScript.mockResolvedValueOnce([{ result: "stop" }]);
    await finish();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it.each([
    "https://www.linkedin.com/login",
    "https://www.linkedin.com/checkpoint/challenge",
    `${first}?currentJobId=42`,
    "https://www.linkedin.com.example.com/jobs/view/123/",
  ])("never reads a redirected page at %s", async (url) => {
    const s = session(next);
    s.tab.url = url;
    await finish();
    expect(s.executeScript).not.toHaveBeenCalled();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it("never closes or navigates the tab once the user claims it", async () => {
    const s = session(next, { state: "next", postingId: "456" });
    const running = resolveLinks(scanId, read);
    await vi.advanceTimersByTimeAsync(250);
    s.tabs.onActivated.addListener.mock.calls[0]?.[0]({ tabId: 2 });
    await vi.runAllTimersAsync();
    await running;
    expect(s.executeScript).not.toHaveBeenCalled();
    expect(s.tabs.remove).not.toHaveBeenCalled();
    expect(s.tabs.update).not.toHaveBeenCalled();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
  });

  it("does not send a result to a different local installation when options change", async () => {
    const s = session(next);
    const readSettings = vi
      .fn(read)
      .mockResolvedValueOnce(checkSettings({ ...settings, apiOrigin: "http://127.0.0.1:8999" }));
    const check = resolveLinks(scanId, readSettings);
    await vi.runAllTimersAsync();
    await check;
    expect(s.requests).toEqual([{ scanId }]);
    expect(s.tabs.remove.mock.calls).toEqual([[2]]);
  });

  it("stops on a load timeout and cleans up the owned tab", async () => {
    const s = session(next);
    s.tab.status = "loading";
    await finish();
    expect(s.requests).toEqual([{ scanId }, { scanId, stop: true }]);
    expect(s.tabs.remove.mock.calls).toEqual([[2]]);
  });

  it("does not revisit an ID if a response repeats it", async () => {
    const s = session(next, next);
    await finish();
    expect(s.tabs.update).not.toHaveBeenCalled();
    expect(s.requests).toEqual([
      { scanId },
      { scanId, result: { postingId: "123", url: employer } },
      { scanId, stop: true },
    ]);
  });
});
