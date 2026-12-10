import { describe, expect, it } from "vitest";
import type { AccountSite } from "../accounts/run.js";
import type { FormDriver, PageState } from "../driver.js";
import type { GenericFormDriver, GenericPageState } from "../generic-driver.js";
import { deferredFormDriver, deferredGenericDriver } from "./deferred.js";
import { DriverError } from "./driver.js";

// The deferred driver (NS-225) starts the browser on the first open and, once closed, takes no
// further browser action (ADR-0028). A fake launcher stands in for Chromium.

const PAGE: PageState = { kind: "challenge", challenge: "captcha" };

function fakeLauncher(gate?: Promise<void>) {
  const log: string[] = [];
  let launches = 0;
  const driver: FormDriver = {
    open: async (url) => {
      log.push(`open ${url}`);
      return PAGE;
    },
    fillAndSubmit: async () => {
      log.push("submit");
      return PAGE;
    },
    close: async () => {
      log.push("close");
    },
  };
  const launch = async () => {
    launches++;
    log.push("launch");
    if (gate) await gate;
    return driver;
  };
  return { launch, log, launches: () => launches };
}

describe("deferredFormDriver", () => {
  it("launches the browser once, on the first open, then passes every step through", async () => {
    const f = fakeLauncher();
    const d = deferredFormDriver(f.launch);
    expect(f.launches()).toBe(0);
    await d.open("https://boards.greenhouse.io/example/jobs/1");
    await d.fillAndSubmit([], []);
    await d.close();
    expect([f.launches(), f.log]).toEqual([
      1,
      ["launch", "open https://boards.greenhouse.io/example/jobs/1", "submit", "close"],
    ]);
  });

  it("launches nothing when closed before any open, and refuses an open afterwards", async () => {
    const f = fakeLauncher();
    const d = deferredFormDriver(f.launch);
    await d.close();
    await expect(d.open("https://boards.greenhouse.io/example/jobs/1")).rejects.toBeInstanceOf(
      DriverError,
    );
    expect([f.launches(), f.log]).toEqual([0, []]);
  });

  it("closes a browser still starting when closed, and the open never reaches a page", async () => {
    let release = () => {};
    const f = fakeLauncher(new Promise<void>((r) => (release = r)));
    const d = deferredFormDriver(f.launch);
    const opening = d.open("https://boards.greenhouse.io/example/jobs/1").catch((e) => e);
    const closing = d.close();
    release();
    const [opened] = await Promise.all([opening, closing]);
    expect(opened).toBeInstanceOf(DriverError);
    expect(f.log).toEqual(["launch", "close"]);
  });

  it("refuses a step after close, without touching the browser", async () => {
    const f = fakeLauncher();
    const d = deferredFormDriver(f.launch);
    await d.open("https://boards.greenhouse.io/example/jobs/1");
    await d.close();
    await expect(d.fillAndSubmit([], [])).rejects.toBeInstanceOf(DriverError);
    expect(f.log).toEqual(["launch", "open https://boards.greenhouse.io/example/jobs/1", "close"]);
  });

  it("never launches a browser for a submit without an open page", async () => {
    const f = fakeLauncher();
    const d = deferredFormDriver(f.launch);
    await expect(d.fillAndSubmit([], [])).rejects.toBeInstanceOf(DriverError);
    expect(f.launches()).toBe(0);
  });

  it("closes cleanly after a launch that failed, with nothing to close", async () => {
    const d = deferredFormDriver(async () => {
      throw new Error("no chromium at /some/path");
    });
    await expect(d.open("https://boards.greenhouse.io/example/jobs/1")).rejects.toThrow(
      "the browser didn't start (Error)",
    );
    await expect(d.close()).resolves.toBeUndefined();
  });

  // A launch timeout is this machine's trouble: as a DriverError the gateway never counts it
  // against the ATS's breaker, which only a step's own Timeout does.
  it("reports a launch that timed out as a driver error naming only the error's class", async () => {
    const d = deferredFormDriver(async () => {
      const e = new Error("launch timed out after 30000ms");
      e.name = "TimeoutError";
      throw e;
    });
    const failure = await d.open("https://boards.greenhouse.io/example/jobs/1").catch((e) => e);
    expect([failure instanceof DriverError, (failure as Error).message]).toEqual([
      true,
      "the browser didn't start (TimeoutError)",
    ]);
  });
});

// The general filler's deferred driver (NS-316 slice 7c): the same rules for its browser and proxy.
function fakeGenericLauncher(fail = false, gate?: Promise<void>) {
  const log: string[] = [];
  const state: GenericPageState = { kind: "page", url: "https://jobs.example.com/done" };
  const driver: GenericFormDriver = {
    open: async (url) => {
      log.push(`open ${url}`);
      return state;
    },
    fillAndSubmit: async () => {
      log.push("submit");
      return state;
    },
    close: async () => {
      log.push("close");
    },
  };
  const launch = async () => {
    log.push("launch");
    if (gate) await gate;
    if (fail) throw new TypeError("secret detail");
    return driver;
  };
  return { launch, log };
}

describe("deferredGenericDriver", () => {
  it("launches once, on the first open, then passes every step through", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    expect(f.log).toEqual([]);
    await d.open("https://jobs.example.com/apply");
    await d.fillAndSubmit([], []);
    await d.close();
    expect(f.log).toEqual(["launch", "open https://jobs.example.com/apply", "submit", "close"]);
  });

  it("launches nothing when closed before any open, and refuses an open afterwards", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await d.close();
    await expect(d.open("https://jobs.example.com/apply")).rejects.toThrow(DriverError);
    expect(f.log).toEqual([]);
  });

  it("closes a browser still starting when closed, and the open never reaches a page", async () => {
    let release: () => void = () => {};
    const f = fakeGenericLauncher(false, new Promise<void>((r) => (release = r)));
    const d = deferredGenericDriver(f.launch);
    const opening = d.open("https://jobs.example.com/apply");
    const closing = d.close();
    release();
    await expect(opening).rejects.toThrow("the driver closed while the browser was starting");
    await closing;
    expect(f.log).toEqual(["launch", "close"]);
  });

  it("refuses a step after close, without touching the browser", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await d.open("https://jobs.example.com/apply");
    await d.close();
    await expect(d.open("https://jobs.example.com/apply")).rejects.toThrow("the driver is closed");
    await expect(d.fillAndSubmit([], [])).rejects.toThrow("the driver is closed");
    expect(f.log).toEqual(["launch", "open https://jobs.example.com/apply", "close"]);
  });

  it("never launches for a submit without an open page", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await expect(d.fillAndSubmit([], [])).rejects.toThrow("no page is open");
    expect(f.log).toEqual([]);
  });

  it("reports a launch that failed as a driver error naming only the error's class", async () => {
    const f = fakeGenericLauncher(true);
    const d = deferredGenericDriver(f.launch);
    await expect(d.open("https://jobs.example.com/apply")).rejects.toThrow(
      new DriverError("the browser didn't start (TypeError)"),
    );
    await d.close();
    expect(f.log).toEqual(["launch"]);
  });
});

describe("the deferred driver's screenshot (NS-358)", () => {
  it("never launches a browser to take one, and passes it through once one is open", async () => {
    const f = fakeLauncher();
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const launch = async () => ({ ...(await f.launch()), screenshot: async () => PNG });
    const d = deferredFormDriver(launch);
    const beforeOpen = await d.screenshot?.();
    await d.open("https://boards.greenhouse.io/acme/jobs/1");
    const open = await d.screenshot?.();
    await d.close();
    const closed = await d.screenshot?.();
    expect([beforeOpen, open, closed, f.launches()]).toEqual([null, PNG, null, 1]);
  });
});

describe("deferredGenericDriver's Oracle view (NS-391 slice 3d)", () => {
  const INPUT = {
    applyUrl:
      "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001",
    tenantKey: "oracle:acme",
  };

  it("starts the browser for the Oracle view and passes the request through", async () => {
    const f = fakeGenericLauncher();
    const asked: unknown[] = [];
    const site = { section: async () => ({ ok: false as const, unknown: true as const }) };
    const launch = async () => ({
      ...(await f.launch()),
      oracleSite: async (input: typeof INPUT) => {
        asked.push(input);
        return site as never;
      },
    });
    const d = deferredGenericDriver(launch);
    expect([await d.oracleSite?.(INPUT), asked, f.log]).toEqual([site, [INPUT], ["launch"]]);
  });

  it("refuses when the browser has no Oracle view", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await expect(d.oracleSite?.(INPUT)).rejects.toThrow("the driver has no Oracle view");
  });
});

describe("deferredGenericDriver's account view (NS-322 slice 3d-2b)", () => {
  const INPUT = {
    applyUrl: "https://acme.wd5.myworkdayjobs.com/External/job/Remote/Engineer_R1",
    tenantKey: "workday:acme",
  };

  it("starts the browser for the account view and passes the request through", async () => {
    const f = fakeGenericLauncher();
    const asked: unknown[] = [];
    const site = { ats: "Workday" } as AccountSite;
    const launch = async () => ({
      ...(await f.launch()),
      accountSite: async (input: typeof INPUT) => {
        asked.push(input);
        return site;
      },
    });
    const d = deferredGenericDriver(launch);
    expect([await d.accountSite?.(INPUT), asked, f.log]).toEqual([site, [INPUT], ["launch"]]);
  });

  it("refuses when the browser has no account view", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await expect(d.accountSite?.(INPUT)).rejects.toThrow("the driver has no account view");
  });

  it("launches nothing for the account view once closed", async () => {
    const f = fakeGenericLauncher();
    const d = deferredGenericDriver(f.launch);
    await d.close();
    await expect(d.accountSite?.(INPUT)).rejects.toThrow(DriverError);
    expect(f.log).toEqual([]);
  });
});
