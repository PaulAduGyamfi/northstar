import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import type { CheckingProxy } from "./checking-proxy.js";
import type { AddressChecks } from "./generic-browser.js";
import {
  type BrowserLauncher,
  GENERIC_BROWSER_ARGS,
  type GenericBrowserLauncher,
  launchFormDriver,
  launchGenericBrowser,
  launchGenericDriver,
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

function fakeGenericLauncher(log: string[], fail?: "launch" | "newPage") {
  const options: unknown[] = [];
  const launcher: GenericBrowserLauncher = {
    launch: async (o) => {
      log.push("launch");
      options.push(o);
      if (fail === "launch") throw new Error("no browser");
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
              return fakePage({ pages: {} });
            },
          };
        },
        close: async () => {
          log.push("browser.close");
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
  it("starts the proxy first, then Chromium through it with loopback proxied and WebRTC held to the proxy", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log);
    await launchGenericBrowser(
      {
        executablePath: "/opt/browsers/chromium",
        isPublicAddress: () => true,
        startProxy: startProxyInto(log),
      },
      launcher,
    );
    expect([log, options]).toEqual([
      ["proxy.start", "launch", "newContext", "newPage"],
      [
        {
          headless: true,
          executablePath: "/opt/browsers/chromium",
          proxy: { server: "http://127.0.0.1:41234", bypass: "<-loopback>" },
          args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
        },
        { acceptDownloads: false, serviceWorkers: "block" },
      ],
    ]);
    expect(GENERIC_BROWSER_ARGS).toEqual([
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]);
  });

  it("closes the browser, then the proxy, once, however often it is closed", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const session = await launchGenericBrowser(
      { isPublicAddress: () => true, startProxy: startProxyInto(log) },
      launcher,
    );
    await session.close();
    await session.close();
    expect(log.slice(4)).toEqual(["browser.close", "proxy.close"]);
  });

  it("closes the proxy when the browser won't start", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "launch");
    await expect(
      launchGenericBrowser(
        { isPublicAddress: () => true, startProxy: startProxyInto(log) },
        launcher,
      ),
    ).rejects.toThrow("no browser");
    expect(log).toEqual(["proxy.start", "launch", "proxy.close"]);
  });

  it("closes the browser and the proxy when it can't open a page", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "newPage");
    await expect(
      launchGenericBrowser(
        { isPublicAddress: () => true, startProxy: startProxyInto(log) },
        launcher,
      ),
    ).rejects.toThrow("page crashed");
    expect(log).toEqual([
      "proxy.start",
      "launch",
      "newContext",
      "newPage",
      "browser.close",
      "proxy.close",
    ]);
  });

  it("never starts a browser when the proxy won't start", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    await expect(
      launchGenericBrowser(
        {
          isPublicAddress: () => true,
          startProxy: async () => {
            throw new Error("no port");
          },
        },
        launcher,
      ),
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

  it("closes the browser and the proxy when the driver closes", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const driver = await launchGenericDriver(
      { host: "jobs.example.com", checks: CHECKS, startProxy: startProxyInto(log) },
      launcher,
    );
    await driver.close();
    expect(log.slice(4)).toEqual(["browser.close", "proxy.close"]);
  });
});
