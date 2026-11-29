import { describe, expect, it, vi } from "vitest";
import { CAPTURE_TIMEOUT_MS, captureRequest, pageCapture, resultMessage } from "./capture.js";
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

  it("shows the server's sentence for a refusal as it is", () => {
    const sentence =
      "Northstar couldn't use this page's address. Open the job's own page and try again.";
    expect(ok({ status: "refused", reason: sentence, found: [], missing: [], jobId: null })).toBe(
      sentence,
    );
  });

  it("says a refusal in plain words when the server gave no sentence", () => {
    expect(ok({ status: "refused", found: [], missing: [], jobId: null })).toBe(
      "Northstar couldn't save this page. Open the job's own page and try again.",
    );
  });

  it("says when the page held no posting, and what to try instead", () => {
    expect(ok({ status: "not_a_job", found: [], missing: [], jobId: null })).toBe(
      "Northstar couldn't read a job on this page. Try saving it from the job's own page.",
    );
  });

  it("shows the server's sentence when reading failed, or a plain one to try again", () => {
    const sentence = "Northstar couldn't read this page in time. Try again in a minute.";
    expect([
      ok({ status: "failed", reason: sentence, found: [], missing: [] }),
      ok({ status: "failed", found: [], missing: [] }),
    ]).toEqual([sentence, sentence]);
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
