import { describe, expect, it, vi } from "vitest";
import {
  CAPTURE_TIMEOUT_MS,
  captureRequest,
  captureTab,
  pageCapture,
  readPage,
  resultMessage,
} from "./capture.js";
import { checkSettings } from "./settings.js";

// The extension's plain logic. Synthetic pages and tokens only; nothing calls the network.
const SETTINGS = { apiOrigin: "http://127.0.0.1:8787", token: "test-extension-token" };

describe("pageCapture", () => {
  it("keeps the URL and title and trims the text", () => {
    expect(
      pageCapture({ url: "https://jobs.example.com/1", title: " Engineer ", text: "  Hiring  " }),
    ).toEqual({ url: "https://jobs.example.com/1", title: "Engineer", text: "Hiring" });
  });

  it("cuts the text at 20,000 characters, the API's limit", () => {
    const c = pageCapture({
      url: "https://jobs.example.com/1",
      title: "",
      text: "x".repeat(25_000),
    });
    expect(c?.text).toHaveLength(20_000);
  });

  it("drops a title over 500 characters rather than sending one the API refuses", () => {
    const c = pageCapture({ url: "https://jobs.example.com/1", title: "t".repeat(501), text: "x" });
    expect(c?.title).toBe("");
  });

  it("captures nothing from a page that isn't http(s), such as the browser's own pages", () => {
    expect(pageCapture({ url: "chrome://settings", title: "Settings", text: "x" })).toBeNull();
  });

  it("captures nothing from a URL over 2,048 characters, which the API would refuse", () => {
    const url = `https://jobs.example.com/1?${"t".repeat(2048)}`;
    expect(pageCapture({ url, title: "x", text: "Hiring" })).toBeNull();
  });

  it("captures nothing from a page with no text", () => {
    expect(pageCapture({ url: "https://jobs.example.com/1", title: "x", text: "   " })).toBeNull();
  });
});

describe("Save to Northstar on a LinkedIn job", () => {
  const url = "https://www.linkedin.com/jobs/view/123/";
  const employer = "https://jobs.example.com/en_US/careers/JobDetail?jobId=456&source=SN_LinkedIn";
  const wrapper = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(employer)}&urlhash=example&mt=tracking`;
  const page = { url, title: "Engineer", text: "Hiring" };

  it("uses scoped LinkedIn details for a manual save without reading unrelated page text", async () => {
    const details = {
      title: "Engineer",
      company: "Example",
      location: "Dallas",
      description: "Hiring engineers",
    };
    const executeScript = vi
      .fn()
      .mockResolvedValue([{ result: { hrefs: [employer, wrapper], details } }]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    try {
      const tabUrl = "https://www.linkedin.com/jobs/search/?currentJobId=123";
      const captured = await captureTab(5, tabUrl);
      expect(executeScript).toHaveBeenCalledExactlyOnceWith({
        target: { tabId: 5, frameIds: [0] },
        func: expect.any(Function),
        args: [tabUrl, "123"],
      });
      if (!captured) throw new Error("missing capture");
      expect(JSON.parse(String(captureRequest(SETTINGS, captured).init.body))).toEqual({
        linkedinPostingId: "123",
        url: employer,
        title: details.title,
        text: details.description,
        details,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("waits for a late description on the same job before falling back to the active tab", async () => {
    vi.useFakeTimers();
    const details = { description: "Late posting" };
    const executeScript = vi
      .fn()
      .mockResolvedValueOnce([{ result: { hrefs: [wrapper] } }])
      .mockResolvedValueOnce([{ result: { hrefs: [employer], details } }]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    try {
      const pending = captureTab(5, url);
      await vi.runAllTimersAsync();
      expect(await pending).toEqual({
        title: "",
        text: details.description,
        linkedinPostingId: "123",
        url: employer,
        details,
      });
      expect(executeScript).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("retains explicit save when no description is available but stops on a stale selection", async () => {
    vi.useFakeTimers();
    const executeScript = vi.fn(async ({ func }) =>
      func === readPage
        ? [{ result: { ...page, applyHrefs: [wrapper] } }]
        : [{ result: { hrefs: [wrapper] } }],
    );
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    try {
      const pending = captureTab(5, url);
      await vi.runAllTimersAsync();
      expect(await pending).toEqual({ ...page, linkedinPostingId: "123", url: employer });
      expect(executeScript).toHaveBeenCalledTimes(7);
      vi.stubGlobal("chrome", {
        scripting: { executeScript: vi.fn().mockResolvedValue([{ result: "missing" }]) },
      });
      expect(await captureTab(5, url)).toBeNull();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("reads only the visible company Apply action and sends the employer URL without LinkedIn tracking", () => {
    const querySelectorAll = vi.fn(() => [
      { href: wrapper, checkVisibility: () => true },
      { href: "https://jobs.example.com/other", checkVisibility: () => false },
    ]);
    vi.stubGlobal("location", new URL(url));
    vi.stubGlobal("document", {
      title: page.title,
      body: { innerText: page.text },
      querySelectorAll,
    });
    try {
      const captured = pageCapture(readPage());
      expect(querySelectorAll).toHaveBeenCalledWith(
        'a[href][aria-label="Apply on company website" i]:not([aria-disabled="true" i])',
      );
      expect(captured).toEqual({ ...page, url: employer, linkedinPostingId: "123" });
      if (!captured) throw new Error("missing capture");
      expect(JSON.parse(String(captureRequest(SETTINGS, captured).init.body))).toEqual(captured);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    "https://www.linkedin.com/jobs/search/?currentJobId=123",
    "https://www.linkedin.com/jobs/view/engineer-at-example-123",
    "https://www.linkedin.com/jobs/view/123/?currentJobId=123",
  ])("recognizes the selected job on %s and accepts two copies of the same action", (url) => {
    expect(pageCapture({ ...page, url, applyHrefs: [employer, wrapper] })).toEqual({
      ...page,
      url: employer,
      linkedinPostingId: "123",
    });
  });

  it.each([
    "https://www.linkedin.com/jobs/search/",
    "https://www.linkedin.com/jobs/search/?currentJobId=0",
    "https://www.linkedin.com/jobs/search/?currentJobId=123&currentJobId=456",
    "https://www.linkedin.com/jobs/view/123/?currentJobId=456",
    "https://www.linkedin.com/feed/?currentJobId=123",
  ])("keeps the original capture without attributing an alert on %s", (url) => {
    expect(pageCapture({ ...page, url, applyHrefs: [employer] })).toEqual({ ...page, url });
  });

  it("uses an explicit company action on another job site without attributing a LinkedIn alert", () => {
    const url = "https://linkedin.com.example.com/jobs/view/123";
    expect(pageCapture({ ...page, url, applyHrefs: [employer] })).toEqual({
      ...page,
      url: employer,
      externalApply: true,
    });
  });

  it("explains a missing employer link only after a successful manual save", () => {
    expect(resultMessage(200, { status: "unchanged" }, url)).toBe(
      "Already in Northstar. No clear company link was found. Save from the employer’s site to add one.",
    );
    expect(resultMessage(200, { status: "unchanged" }, employer)).toBe("Already in Northstar.");
  });

  it("never attributes a conflicting, missing or unsafe employer destination", () => {
    for (const applyHrefs of [
      [],
      [employer, "https://jobs.example.com/other"],
      ["javascript:void(0)"],
    ]) {
      expect(pageCapture({ ...page, applyHrefs })).toEqual(page);
    }
  });
});

describe("captureRequest", () => {
  it("posts JSON to the API's /jobs/capture with the extension token", () => {
    const capture = { url: "https://jobs.example.com/1", title: "Engineer", text: "Hiring" };
    const { url, init } = captureRequest(SETTINGS, capture);
    expect(url).toBe("http://127.0.0.1:8787/jobs/capture");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer test-extension-token",
    });
    expect(JSON.parse(String(init.body))).toEqual(capture);
  });

  it("gives up on the API after CAPTURE_TIMEOUT_MS (NS-176)", async () => {
    vi.useFakeTimers();
    try {
      const { init } = captureRequest(SETTINGS, {
        url: "https://jobs.example.com/1",
        title: "Engineer",
        text: "Hiring",
      });
      const before = init.signal?.aborted;
      await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS);
      expect([before, init.signal?.aborted]).toEqual([false, true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("resultMessage", () => {
  const ok = (body: object) => resultMessage(200, { jobId: "job-1", reason: null, ...body });

  it("names the fields found for a new job", () => {
    expect(ok({ status: "created", found: ["title", "company"], missing: ["salary"] })).toBe(
      "Saved to Northstar. Found: title, company. Missing: salary.",
    );
  });

  it("says a page that adds a source to a known job was saved there", () => {
    expect(ok({ status: "merged", found: [], missing: [] })).toBe(
      "Saved: added as another source for a job already in Northstar.",
    );
  });

  it("says a known posting is already saved", () => {
    expect(ok({ status: "unchanged", found: [], missing: [] })).toBe("Already in Northstar.");
  });

  it("words a refusal from its status, never the server's own text", () => {
    const words =
      "Northstar couldn't use this page's address. Open the job's own page and try again.";
    expect([
      ok({ status: "refused", reason: "--url must be an http(s) link", found: [], missing: [] }),
      ok({ status: "refused", found: [], missing: [], jobId: null }),
    ]).toEqual([words, words]);
  });

  it("says when the page held no posting, and what to try instead", () => {
    expect(ok({ status: "not_a_job", found: [], missing: [], jobId: null })).toBe(
      "Northstar couldn't read a job on this page. Try saving it from the job's own page.",
    );
  });

  it("words a failed read from its status, never the page's answer", () => {
    const words = "Northstar couldn't read this page. Try again in a minute.";
    expect([
      ok({ status: "failed", reason: "the page answered 403", found: [], missing: [] }),
      ok({ status: "failed", found: [], missing: [] }),
    ]).toEqual([words, words]);
  });

  it("points to the options when the token is refused", () => {
    expect(resultMessage(401, { error: "unauthenticated" })).toBe(
      "Northstar didn't accept the extension key. Check it in the extension's options.",
    );
  });

  it("says Northstar hit an error on a server error, not that it is down", () => {
    expect(resultMessage(500, { error: "internal" })).toBe(
      "Northstar hit a problem saving this page. Try again in a minute.",
    );
  });

  it("says the extension is out of date when the API refuses the request's shape", () => {
    expect(resultMessage(400, { error: "invalid_input" })).toBe(
      "Northstar couldn't read this request. Reload the extension, then try again.",
    );
  });

  it("asks to wait after too many wrong tokens", () => {
    expect(resultMessage(429, { error: "throttled" })).toBe(
      "Too many wrong keys. Wait a minute, then check the key in the extension's options.",
    );
  });

  it("says Northstar is unreachable when there was no answer", () => {
    expect(resultMessage(0, null)).toBe(
      "Northstar isn't running on this computer. Start it, then try again.",
    );
  });

  it("never says Northstar isn't running when something answered in a way it didn't expect", () => {
    const unexpected =
      "Northstar's answer didn't make sense to the extension. Reload the extension, then try again.";
    expect([
      resultMessage(404, null),
      resultMessage(200, null),
      resultMessage(200, { status: "something_new" }),
    ]).toEqual([unexpected, unexpected, unexpected]);
  });
});

describe("checkSettings", () => {
  it("accepts the local API and a token", () => {
    expect(checkSettings(SETTINGS)).toEqual({ ok: true, settings: SETTINGS });
  });

  it("refuses an API origin that isn't 127.0.0.1, so the token never leaves the machine", () => {
    expect(checkSettings({ ...SETTINGS, apiOrigin: "https://api.example.com" })).toEqual({
      ok: false,
      message: "The address must look like http://127.0.0.1:8787.",
    });
  });

  it("refuses an empty token", () => {
    expect(checkSettings({ ...SETTINGS, token: " " })).toEqual({
      ok: false,
      message: "Paste your extension key first.",
    });
  });
});
