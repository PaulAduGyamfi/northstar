import { createSocket } from "node:dgram";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, it, vi } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import type { CheckingProxy } from "./checking-proxy.js";
import type { AddressChecks } from "./generic-browser.js";
import {
  BROWSER_CLOSE_MS,
  type BrowserLauncher,
  GENERIC_BROWSER_ARGS,
  type GenericBrowserLauncher,
  gatherAgainst,
  launchFormDriver,
  launchGenericBrowser,
  launchGenericDriver,
  launchSession,
  UnsafeBrowser,
  webRtcHeld,
} from "./launch.js";
import { fakePage } from "./test/page.js";

// Starting the browser (NS-142) with a fake launcher: no browser runs in these tests.

function fakeLauncher(failNewPage = false) {
  const calls: string[] = [];
  const options: unknown[] = [];
  const launcher: BrowserLauncher = {
    launch: async (o) => {
      calls.push("launch");
      options.push(o);
      return {
        newContext: async (c) => {
          calls.push("newContext");
          options.push(c);
          return {
            newPage: async () => {
              calls.push("newPage");
              if (failNewPage) throw new Error("page crashed");
              return fakePage({ pages: {} });
            },
          };
        },
        close: async () => {
          calls.push("browser.close");
        },
      };
    },
  };
  return { launcher, calls, options };
}

describe("launchFormDriver", () => {
  it("starts headless Chromium with a fresh context, downloads off and service workers blocked", async () => {
    const { launcher, calls, options } = fakeLauncher();
    await launchFormDriver(
      { hosts: greenhouse.hosts, executablePath: "/opt/browsers/chromium" },
      launcher,
    );
    expect([calls, options]).toEqual([
      ["launch", "newContext", "newPage"],
      [
        { headless: true, executablePath: "/opt/browsers/chromium" },
        { acceptDownloads: false, serviceWorkers: "block" },
      ],
    ]);
  });

  it("leaves the executable to playwright-core when none is given", async () => {
    const { launcher, options } = fakeLauncher();
    await launchFormDriver({ hosts: greenhouse.hosts }, launcher);
    expect(options[0]).toEqual({ headless: true });
  });

  it("closes the whole browser at once when the driver closes", async () => {
    const { launcher, calls } = fakeLauncher();
    const driver = await launchFormDriver({ hosts: greenhouse.hosts }, launcher);
    await driver.close();
    expect(calls.slice(3)).toEqual(["browser.close"]);
  });

  it("is the only file in the package that imports playwright-core", () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const importers = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .filter((f) => /from\s+["']playwright-core["']/.test(readFileSync(join(root, f), "utf8")));
    expect(importers).toEqual([join("apply", "browser", "launch.ts")]);
  });

  it("closes the browser when it can't open a page", async () => {
    const { launcher, calls } = fakeLauncher(true);
    await expect(launchFormDriver({ hosts: greenhouse.hosts }, launcher)).rejects.toThrow(
      "page crashed",
    );
    expect(calls).toEqual(["launch", "newContext", "newPage", "browser.close"]);
  });
});

// The general filler's browser (NS-316 slice 7c, ADR-0042): a fake launcher and a fake proxy, so
// no browser or socket runs. The real browser's routing is checked in the worker's own test.
function fakeProxy(log: string[]): CheckingProxy {
  return {
    url: "http://127.0.0.1:41234",
    stats: () => ({ opened: 0, refused: {} }),
    close: async () => {
      log.push("proxy.close");
    },
  };
}

// A fake page for the WebRTC check: by default it stands in for a browser that gathered and sent
// nothing (held); a test can pass its own page behaviour instead.
function runnablePage(evaluate: (arg: unknown) => Promise<unknown> = async () => true) {
  const page = fakePage({ pages: {} });
  return {
    ...page,
    evaluate: async <R, A>(_fn: (arg: A) => R, arg: A): Promise<R> => evaluate(arg) as Promise<R>,
  };
}

// How the fake browser server answers `close()` and `kill()`: at once, never, or with an error.
type Answer = "ok" | "hang" | "fail";

function fakeGenericLauncher(
  log: string[],
  fail?: "launch" | "newPage",
  answers: { close?: Answer; kill?: Answer } = {},
) {
  const options: unknown[] = [];
  const answer = (how: Answer | undefined, what: string): Promise<void> => {
    log.push(what);
    if (how === "hang") return new Promise<void>(() => {});
    if (how === "fail") return Promise.reject(new TypeError("browser gone"));
    return Promise.resolve();
  };
  const launcher: GenericBrowserLauncher = {
    launchServer: async (o) => {
      log.push("launch");
      options.push(o);
      if (fail === "launch") throw new Error("no browser");
      return {
        wsEndpoint: () => "ws://127.0.0.1:45678/0123456789abcdef",
        close: () => answer(answers.close, "browser.close"),
        kill: () => answer(answers.kill, "browser.kill"),
      };
    },
    connect: async (ws) => {
      options.push({ connect: ws });
      return {
        newContext: async (c) => {
          log.push("newContext");
          options.push(c);
          return {
            route: async () => {},
            routeWebSocket: async () => {},
            newPage: async () => {
              log.push("newPage");
              if (fail === "newPage") throw new Error("page crashed");
              return runnablePage();
            },
          };
        },
      };
    },
  };
  return { launcher, options };
}

const startProxyInto = (log: string[]) => async () => {
  log.push("proxy.start");
  return fakeProxy(log);
};

const CHECKS: AddressChecks = {
  isPublicAddress: () => true,
  resolvesPublic: async () => true,
  prohibited: () => false,
};

describe("launchGenericBrowser", () => {
  it("starts the proxy first, then Chromium through it on a loopback-only server, with loopback proxied and WebRTC held to the proxy", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log);
    await launchSession(
      { executablePath: "/opt/browsers/chromium" },
      launcher,
      startProxyInto(log),
    );
    expect([log, options]).toEqual([
      ["proxy.start", "launch", "newContext", "newPage"],
      [
        {
          headless: true,
          executablePath: "/opt/browsers/chromium",
          proxy: { server: "http://127.0.0.1:41234", bypass: "<-loopback>" },
          args: ["--webrtc-ip-handling-policy=disable_non_proxied_udp"],
          host: "127.0.0.1",
          port: 0,
        },
        { connect: "ws://127.0.0.1:45678/0123456789abcdef" },
        { acceptDownloads: false, serviceWorkers: "block" },
      ],
    ]);
    expect(GENERIC_BROWSER_ARGS).toEqual(["--webrtc-ip-handling-policy=disable_non_proxied_udp"]);
  });

  it("closes the browser, then the proxy, once, however often it is closed", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const session = await launchSession({}, launcher, startProxyInto(log));
    await session.close();
    await session.close();
    expect(log.slice(4)).toEqual(["browser.close", "proxy.close"]);
  });

  it("closes the proxy when the browser won't start", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "launch");
    await expect(launchSession({}, launcher, startProxyInto(log))).rejects.toThrow("no browser");
    expect(log).toEqual(["proxy.start", "launch", "proxy.close"]);
  });

  it("closes the browser and the proxy when it can't open a page", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "newPage");
    await expect(launchSession({}, launcher, startProxyInto(log))).rejects.toThrow("page crashed");
    expect(log).toEqual([
      "proxy.start",
      "launch",
      "newContext",
      "newPage",
      "browser.kill",
      "proxy.close",
    ]);
  });

  it("closes the browser and the proxy, and refuses, when WebRTC isn't held to the proxy", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    await expect(
      launchSession({}, launcher, startProxyInto(log), async () => false),
    ).rejects.toBeInstanceOf(UnsafeBrowser);
    expect(log).toEqual([
      "proxy.start",
      "launch",
      "newContext",
      "newPage",
      "browser.kill",
      "proxy.close",
    ]);
  });

  it("never starts a browser when the proxy won't start", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    await expect(
      launchSession({}, launcher, async () => {
        throw new Error("no port");
      }),
    ).rejects.toThrow("no port");
    expect(log).toEqual([]);
  });

  it("starts its own checking proxy on loopback when none is given, and closes it with the session", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log);
    const session = await launchGenericBrowser({ isPublicAddress: () => true }, launcher);
    const server = (options[0] as { proxy: { server: string } }).proxy.server;
    expect(server).toBe(session.proxy.url);
    expect(server).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await session.close();
    expect(log.at(-1)).toBe("browser.close");
  });
});

describe("launchGenericDriver", () => {
  it("gives the proxy the driver's own address rule", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log);
    const asked: string[] = [];
    const driver = await launchGenericDriver(
      {
        host: "jobs.example.com",
        checks: {
          ...CHECKS,
          isPublicAddress: (a) => {
            asked.push(a);
            return false;
          },
        },
      },
      launcher,
    );
    // The browser's proxy, asked for a tunnel to a literal address: the driver's rule decides.
    const server = new URL((options[0] as { proxy: { server: string } }).proxy.server);
    const socket = connect({ host: "127.0.0.1", port: Number(server.port) });
    socket.on("error", () => {});
    socket.write("CONNECT 10.0.0.1:443 HTTP/1.1\r\nHost: 10.0.0.1:443\r\n\r\n");
    const first = await new Promise<string>((r) => socket.once("data", (d) => r(d.toString())));
    socket.destroy();
    await driver.close();
    expect([first.split("\r\n")[0], asked]).toEqual(["HTTP/1.1 403 Forbidden", ["10.0.0.1"]]);
  });

  it("closes the browser and stops its checking proxy when the driver closes", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log);
    const driver = await launchGenericDriver(
      { host: "jobs.example.com", checks: CHECKS },
      launcher,
    );
    const server = new URL((options[0] as { proxy: { server: string } }).proxy.server);
    await driver.close();
    // The proxy no longer listens: a connection to its port is refused.
    const refused = await new Promise<boolean>((resolve) => {
      const s = connect({ host: "127.0.0.1", port: Number(server.port) });
      s.once("connect", () => {
        s.destroy();
        resolve(false);
      });
      s.once("error", () => resolve(true));
    });
    expect([log.slice(3), refused]).toEqual([["browser.close"], true]);
  });
});

describe("webRtcHeld", () => {
  it("says no when the page's WebRTC sends a packet to the local STUN port", async () => {
    // The page stands in for a browser that ignores the switch: it sends one datagram to the
    // STUN server it was given.
    const page = runnablePage(async (arg) => {
      const { stun } = arg as { stun: string };
      const port = Number(stun.split(":").at(-1));
      const out = createSocket("udp4");
      await new Promise<void>((resolve) => out.send("probe", port, "127.0.0.1", () => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 50));
      out.close();
      return true;
    });
    expect(await webRtcHeld(page)).toBe(false);
  });

  it("says no when the page has no WebRTC to show the hold with", async () => {
    // gatherAgainst run here, in Node, where there is no RTCPeerConnection.
    const page = runnablePage(async (arg) => gatherAgainst(arg as { stun: string; ms: number }));
    expect(await webRtcHeld(page)).toBe(false);
  });

  it("says yes when nothing reaches the local STUN port", async () => {
    expect(await webRtcHeld(runnablePage())).toBe(true);
  });
});

describe("closing the general filler's browser (NS-343)", () => {
  const exporter = new InMemorySpanExporter();

  afterEach(() => {
    vi.useRealTimers();
    trace.disable();
    exporter.reset();
  });

  const traced = () =>
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
  const closeSpans = () =>
    exporter
      .getFinishedSpans()
      .filter((s) => s.name === "apply.browser_close")
      .map((s) => s.attributes);

  it("kills a browser that won't close within the limit, then closes the proxy", async () => {
    traced();
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, { close: "hang" });
    const session = await launchSession({}, launcher, startProxyInto(log));
    const closing = session.close();
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    await closing;
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "browser.kill", "proxy.close"],
      [
        {
          "northstar.browser_close.error": "BrowserCloseTimeout",
          "northstar.browser_close.outcome": "killed",
        },
      ],
    ]);
  });

  it("never kills a browser that closes in time", async () => {
    traced();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const session = await launchSession({}, launcher, startProxyInto(log));
    await session.close();
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "proxy.close"],
      [{ "northstar.browser_close.outcome": "closed" }],
    ]);
  });

  it("kills a browser whose close fails, recording the error's class only", async () => {
    traced();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, { close: "fail" });
    const session = await launchSession({}, launcher, startProxyInto(log));
    await session.close();
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "browser.kill", "proxy.close"],
      [
        {
          "northstar.browser_close.error": "TypeError",
          "northstar.browser_close.outcome": "killed",
        },
      ],
    ]);
  });

  it("still closes the proxy when the kill never finishes, and says so", async () => {
    traced();
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, { close: "hang", kill: "hang" });
    const session = await launchSession({}, launcher, startProxyInto(log));
    const closing = session.close();
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS + 60_000);
    await closing;
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "browser.kill", "proxy.close"],
      [
        {
          "northstar.browser_close.error": "BrowserCloseTimeout",
          "northstar.browser_close.kill_error": "BrowserCloseTimeout",
          "northstar.browser_close.outcome": "kill_failed",
        },
      ],
    ]);
  });
});
