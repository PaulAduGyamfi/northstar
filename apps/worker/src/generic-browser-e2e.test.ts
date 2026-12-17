import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { existsSync } from "node:fs";
import { type AddressInfo, createServer, type Server } from "node:net";
import {
  GENERIC_BROWSER_ARGS,
  type GenericBrowser,
  type GenericBrowserLauncher,
  launchGenericBrowser,
  type ProxyRefusal,
  UnsafeBrowser,
  webRtcHeld,
} from "@northstar/gateways";
import { isPublicAddress } from "@northstar/sources";
import { chromium, type LaunchOptions } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

// The shared browser guard's marker for a named positive control (NS-491,
// packages/gateways/src/test/browser-proxy.ts): only the names on its list launch with no proxy.
const POSITIVE_CONTROL = Symbol.for("northstar.test.positiveControl");

// The general filler's browser in a real Chromium (NS-316 slice 7c, ADR-0042 item 8): every
// connection goes through the session's checking proxy, so neither a direct request to this
// machine nor a career site's redirect hop to it ever reaches a local service, and WebRTC can't go
// around the proxy either, nor WebTransport (NS-342). Local listeners stand in for those services and count every connection
// (or UDP packet) at the socket, so a TLS attempt that would never parse as HTTP still counts. The
// first page is answered by a browser route (never the network), the way a hostile site would
// answer. Only `packages/sources`' real address rule decides. The proxy resolves no name and dials
// nothing here, so the test never reaches the network: Chromium's own background requests are
// refused like everything else (as `lookup_failed`, which no assertion below counts).

// The browser: as the beta test finds it (NORTHSTAR_E2E_CHROMIUM, the pre-installed one, else the
// build CI installs). In CI a missing browser fails the test instead of skipping it.
const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const IN_CI = process.env.CI === "true";
const RUNS = CHROMIUM !== null || IN_CI;
// Playwright's headless shell ignores the WebRTC switch, so the session's own check must refuse it.
const HEADLESS_SHELL =
  [process.env.NORTHSTAR_E2E_HEADLESS_SHELL, "/opt/pw-browsers/chromium_headless_shell"].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;

// What reached this machine's stand-in services: TCP connections on 127.0.0.1 (and ::1 where the
// machine has it) and UDP packets on 127.0.0.1 (and ::1 likewise).
let reached = 0;
let v4: Server;
let v6: Server | null = null;
let udp: UdpSocket;
let udp6: UdpSocket | null = null;
let port = 0;
let udpPort = 0;
let session: GenericBrowser | null = null;

function listen(server: Server, host: string, at: number): Promise<boolean> {
  return new Promise((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(at, host, () => resolve(true));
  });
}

beforeEach(async () => {
  reached = 0;
  const count = (socket: { destroy(): void }) => {
    reached++;
    socket.destroy();
  };
  v4 = createServer(count);
  await listen(v4, "127.0.0.1", 0);
  port = (v4.address() as AddressInfo).port;
  // The same port on ::1 when this machine has IPv6 loopback; otherwise that case is left out.
  const six = createServer(count);
  v6 = (await listen(six, "::1", port)) ? six : null;
  udp = createSocket("udp4");
  udp.on("message", () => {
    reached++;
  });
  // UDP on the TCP stand-ins' own port, so a WebTransport probe to it would be counted whether it
  // went out over UDP or TCP.
  await new Promise<void>((resolve) => udp.bind(port, "127.0.0.1", () => resolve()));
  udpPort = udp.address().port;
  // The same UDP port on ::1 when this machine has IPv6 loopback, for WebTransport's [::1] form.
  const sixUdp = createSocket("udp6");
  sixUdp.on("message", () => {
    reached++;
  });
  const bound = await new Promise<boolean>((resolve) => {
    sixUdp.once("error", () => resolve(false));
    sixUdp.bind(udpPort, "::1", () => resolve(true));
  });
  if (bound) udp6 = sixUdp;
  else sixUdp.close();
});

afterEach(async () => {
  await session?.close();
  session = null;
  await new Promise<void>((resolve) => v4.close(() => resolve()));
  if (v6) await new Promise<void>((resolve) => v6?.close(() => resolve()));
  await new Promise<void>((resolve) => udp.close(() => resolve()));
  if (udp6) await new Promise<void>((resolve) => udp6?.close(() => resolve()));
  udp6 = null;
});

// Chromium's own local network access checks also stop a public page reaching this machine, so a
// zero behind them could be theirs, not the proxy's. This feature, turned off, is the one thing a
// WebTransport case adds to the browser (found on Chromium 1243: with only it off and no proxy, the
// probe below sends QUIC datagrams to a local port; with it on, nothing).
const LOCAL_NETWORK_CHECKS = "LocalNetworkAccessChecks";

// Playwright starts Chromium with its own `--disable-features=<list>`, and Chromium keeps only the
// last of a repeated switch (on Chromium 1243 a second one turned Playwright's HttpsUpgrades back
// on). So the list is read from the browser's own chrome://version once, and the last switch is
// that whole list plus the feature (checked on Chromium 1243: HttpsUpgrades stays off).
type ChecksOff = { ignoreDefaultArgs: string[]; args: string[] };
let checksOff: Promise<ChecksOff> | null = null;
function localNetworkChecksOff(): Promise<ChecksOff> {
  checksOff ??= (async () => {
    if (CHROMIUM === null) throw new Error("no Chromium for the general filler: install it first");
    const browser = await chromium.launch({
      headless: true,
      executablePath: CHROMIUM,
      proxy: { server: await deadProxy() },
    });
    try {
      const page = await browser.newPage();
      await page.goto("chrome://version");
      const line = (await page.locator("#command_line").textContent()) ?? "";
      const own = line.split(/\s+/).find((arg) => arg.startsWith("--disable-features="));
      // A Playwright that passes no list leaves nothing to keep.
      return own === undefined
        ? { ignoreDefaultArgs: [], args: [`--disable-features=${LOCAL_NETWORK_CHECKS}`] }
        : { ignoreDefaultArgs: [own], args: [`${own},${LOCAL_NETWORK_CHECKS}`] };
    } finally {
      await browser.close();
    }
  })();
  return checksOff;
}

// The session's own launch (the checking proxy, its bypass rule and GENERIC_BROWSER_ARGS) with only
// that feature added to Playwright's disabled ones.
function withoutLocalNetworkChecks(off: ChecksOff): GenericBrowserLauncher {
  return {
    launch: (options) =>
      chromium.launch({
        ...options,
        ignoreDefaultArgs: off.ignoreDefaultArgs,
        args: [...options.args, ...off.args],
      }),
  };
}

async function start(launcher?: GenericBrowserLauncher): Promise<GenericBrowser> {
  if (CHROMIUM === null) throw new Error("no Chromium for the general filler: install it first");
  session = await launchGenericBrowser(
    {
      executablePath: CHROMIUM,
      isPublicAddress,
      proxyPorts: {
        lookup: async () => {
          throw new Error("no lookups in this test");
        },
        connect: () => {
          throw new Error("no outgoing connections in this test");
        },
      },
    },
    launcher ?? chromium,
  );
  return session;
}

// The page opens a WebTransport session (HTTP/3 over UDP) to each URL, as a hostile page could,
// and waits until each is ready, fails or 3 s pass. `missing` means the browser has no
// WebTransport, so a zero would prove nothing.
async function probeWebTransport(urls: string[]): Promise<string[]> {
  // This package has no DOM types: the members of the page's WebTransport it uses.
  type Transport = { ready: Promise<unknown>; close(): void };
  const Ctor = (globalThis as unknown as { WebTransport?: new (url: string) => Transport })
    .WebTransport;
  const outcomes: string[] = [];
  for (const url of urls) {
    if (Ctor === undefined) {
      outcomes.push("missing");
      continue;
    }
    let transport: Transport | null = null;
    try {
      transport = new Ctor(url);
      const opened = transport.ready.then(
        () => "ready",
        () => "failed",
      );
      outcomes.push(
        await Promise.race([
          opened,
          new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 3_000)),
        ]),
      );
    } catch {
      outcomes.push("failed");
    }
    try {
      transport?.close();
    } catch {
      // A transport that never opened may refuse to close: nothing to clean up.
    }
  }
  return outcomes;
}

// The WebTransport targets: this machine's UDP stand-in on 127.0.0.1, and on ::1 where it has one.
function transportUrls(): string[] {
  return [
    `https://127.0.0.1:${udpPort}/probe`,
    ...(udp6 ? [`https://[::1]:${udpPort}/probe`] : []),
  ];
}

// Serves the first page from a browser route (never the network): WebTransport needs a secure
// page, and a career site is a public https one.
async function openSitePage(context: Context, page: Page): Promise<void> {
  await context.route("https://jobs.example.com/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>apply</title>",
    });
  });
  await page.goto("https://jobs.example.com/apply", { waitUntil: "load", timeout: 15_000 });
}

type Page = {
  goto(u: string, o: object): Promise<unknown>;
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
};
type Context = {
  route(
    url: string,
    handler: (route: {
      fulfill(o: {
        status: number;
        headers?: Record<string, string>;
        contentType?: string;
        body?: string;
      }): Promise<void>;
    }) => Promise<void>,
  ): Promise<void>;
};

// Loads a URL and gives back whether it loaded, and the refusals the proxy counted meanwhile.
async function load(
  s: GenericBrowser,
  url: string,
): Promise<{ loaded: boolean; refused: Partial<Record<ProxyRefusal, number>> }> {
  const before = s.proxy.stats().refused;
  let loaded = true;
  try {
    await (s.page as unknown as Page).goto(url, { waitUntil: "load", timeout: 15_000 });
  } catch {
    loaded = false;
  }
  const after = s.proxy.stats().refused;
  const refused: Partial<Record<ProxyRefusal, number>> = {};
  for (const [code, n] of Object.entries(after) as [ProxyRefusal, number][]) {
    const added = n - (before[code] ?? 0);
    if (added > 0) refused[code] = added;
  }
  return { loaded, refused };
}

describe("the general filler's browser behind its checking proxy", () => {
  it.runIf(RUNS)(
    "never reaches a local service by a direct request, each refused at the proxy",
    async () => {
      const s = await start();
      // Each case and the refusal it must meet: plain http is never forwarded, and https to a
      // port other than 443 is refused by port before any address check.
      const cases: [string, ProxyRefusal][] = [
        [`http://127.0.0.1:${port}/direct`, "not_connect"],
        [`https://127.0.0.1:${port}/direct`, "port"],
        [`http://localhost:${port}/direct`, "not_connect"],
        ["http://169.254.169.254/latest/meta-data/", "not_connect"],
        ["https://169.254.169.254/latest/meta-data/", "not_public"],
        ...(v6
          ? ([[`http://[::1]:${port}/direct`, "not_connect"]] as [string, ProxyRefusal][])
          : []),
      ];
      const seen: [string, boolean, boolean][] = [];
      for (const [url, code] of cases) {
        const { loaded, refused } = await load(s, url);
        seen.push([url, loaded, (refused[code] ?? 0) >= 1]);
      }
      expect([seen, reached]).toEqual([cases.map(([url]) => [url, false, true]), 0]);
    },
    90_000,
  );

  it.runIf(RUNS)(
    "never follows a career site's redirect hop to a local service",
    async () => {
      const s = await start();
      const context = s.context as unknown as Context;
      // The site's answers, never from the network: a 302 and a 307 to this machine's services.
      await context.route("https://jobs.example.com/**", async (route) => {
        await route.fulfill({
          status: 302,
          headers: { location: `http://127.0.0.1:${port}/hop` },
        });
      });
      await context.route("https://careers.example.com/**", async (route) => {
        await route.fulfill({
          status: 307,
          headers: { location: `https://localhost:${port}/hop` },
        });
      });
      const http = await load(s, "https://jobs.example.com/apply");
      const tls = await load(s, "https://careers.example.com/apply");
      // Each hop really reached the proxy and was refused there, for its own reason.
      expect([
        http.loaded,
        (http.refused.not_connect ?? 0) >= 1,
        tls.loaded,
        (tls.refused.port ?? 0) >= 1,
        reached,
        s.proxy.stats().opened,
      ]).toEqual([false, true, false, true, 0, 0]);
    },
    60_000,
  );

  it.runIf(RUNS)(
    "never lets a page's WebRTC reach a local STUN server around the proxy",
    async () => {
      const s = await start();
      const context = s.context as unknown as Context;
      await context.route("https://jobs.example.com/**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<!doctype html><title>apply</title>",
        });
      });
      const page = s.page as unknown as Page;
      await page.goto("https://jobs.example.com/apply", { waitUntil: "load", timeout: 15_000 });
      // The page gathers ICE candidates against a STUN server on this machine, as a hostile page
      // could, and waits until gathering ends (or 5 s).
      const gathered = await page.evaluate(async (stun: string) => {
        // This package has no DOM types: the members of the page's peer connection it uses.
        type Peer = {
          createDataChannel(l: string): unknown;
          createOffer(): Promise<unknown>;
          setLocalDescription(d: unknown): Promise<void>;
          iceGatheringState: string;
          addEventListener(e: string, l: () => void): void;
          close(): void;
        };
        const Ctor = (
          globalThis as unknown as {
            RTCPeerConnection: new (c: { iceServers: { urls: string }[] }) => Peer;
          }
        ).RTCPeerConnection;
        const pc = new Ctor({ iceServers: [{ urls: stun }] });
        pc.createDataChannel("probe");
        await pc.setLocalDescription(await pc.createOffer());
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          pc.addEventListener("icegatheringstatechange", () => {
            if (pc.iceGatheringState === "complete") done();
          });
          setTimeout(done, 5_000);
        });
        pc.close();
        return true;
      }, `stun:127.0.0.1:${udpPort}`);
      expect([gathered, reached]).toEqual([true, 0]);
    },
    60_000,
  );

  it.runIf(HEADLESS_SHELL !== null)(
    "refuses a browser that lets WebRTC around the proxy, before any site is opened",
    async () => {
      const shell = HEADLESS_SHELL as string;
      await expect(
        launchGenericBrowser({ executablePath: shell, isPublicAddress }, chromium),
      ).rejects.toBeInstanceOf(UnsafeBrowser);
      expect(reached).toBe(0);
    },
    60_000,
  );

  it.runIf(RUNS)(
    "sees a WebRTC leak when the switch is left off, so its zero above means something",
    async () => {
      // The positive control: the same Chromium with no WebRTC switch and no proxy rule for it.
      // The check must see packets reach its local STUN port, or it could never catch one.
      if (CHROMIUM === null)
        throw new Error("no Chromium for the general filler: install it first");
      // Named in the shared guard's list (NS-491): it must run with no proxy at all, and
      // `--no-proxy-server` keeps the machine's own proxy settings out too.
      const browser = await chromium.launch({
        headless: true,
        executablePath: CHROMIUM,
        args: ["--no-proxy-server"],
        [POSITIVE_CONTROL]: "webrtc-without-proxy",
      } as LaunchOptions);
      try {
        const page = await (await browser.newContext()).newPage();
        expect(await webRtcHeld(page)).toBe(false);
      } finally {
        await browser.close();
      }
    },
    60_000,
  );

  it.runIf(RUNS)(
    "never lets a page's WebTransport reach a local service around the proxy",
    async () => {
      // The session as the worker launches it, with only Chromium's local network checks off, so
      // the checking proxy is the one thing between the page and this machine.
      const s = await start(withoutLocalNetworkChecks(await localNetworkChecksOff()));
      const page = s.page as unknown as Page;
      await openSitePage(s.context as unknown as Context, page);
      const outcomes = await page.evaluate(probeWebTransport, transportUrls());
      // Each attempt really ran (the browser has WebTransport) and never opened, and not one UDP
      // datagram or TCP connection reached the target port or the other stand-ins.
      expect([outcomes.map((o) => o === "failed" || o === "timeout"), reached]).toEqual([
        transportUrls().map(() => true),
        0,
      ]);
    },
    60_000,
  );

  it.runIf(RUNS)(
    "sees WebTransport reach a local port with no proxy, so its zero above means something",
    async () => {
      // The positive control: the same Chromium, args, context options, probe and feature list,
      // with no proxy at all (`--no-proxy-server`, so this machine's own proxy settings don't
      // apply either).
      if (CHROMIUM === null)
        throw new Error("no Chromium for the general filler: install it first");
      const off = await localNetworkChecksOff();
      // Named in the shared guard's list (NS-491): it must run with no proxy at all.
      const browser = await chromium.launch({
        headless: true,
        executablePath: CHROMIUM,
        ignoreDefaultArgs: off.ignoreDefaultArgs,
        args: [...GENERIC_BROWSER_ARGS, "--no-proxy-server", ...off.args],
        [POSITIVE_CONTROL]: "webtransport-without-proxy",
      } as LaunchOptions);
      try {
        const context = await browser.newContext({
          acceptDownloads: false,
          serviceWorkers: "block",
        });
        const page = (await context.newPage()) as unknown as Page;
        await openSitePage(context as unknown as Context, page);
        const outcomes = await page.evaluate(probeWebTransport, [
          `https://127.0.0.1:${udpPort}/probe`,
        ]);
        // The attempt ran, and its QUIC datagrams reached the local listener.
        expect([outcomes[0] === "missing", reached >= 1]).toEqual([false, true]);
      } finally {
        await browser.close();
      }
    },
    60_000,
  );
});
