import { createSocket } from "node:dgram";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { chromium } from "playwright-core";
import type { FormDriver } from "../driver.js";
import type { GenericFormDriver } from "../generic-driver.js";
import {
  type CheckingProxy,
  type CheckingProxyOptions,
  startCheckingProxy,
} from "./checking-proxy.js";
import { createPlaywrightDriver, type DriverPage } from "./driver.js";
import { type AddressChecks, createGenericDriver, type GuardContext } from "./generic-browser.js";

// Starts one browser for one submission (NS-142, ADR-0028): headless Chromium through
// playwright-core, which downloads no browser of its own, so the worker gives it the installed
// one (`executablePath`). A fresh context each time: no cookies from another submission,
// downloads off, service workers blocked. The default user agent, no stealth plugin and no
// fingerprint changes (ADR-0003). The driver's `close()` closes the browser.

// The members of playwright-core's `chromium` this uses, so a test can pass a fake.
export type BrowserLauncher = {
  launch(options: { headless: boolean; executablePath?: string }): Promise<{
    newContext(options: { acceptDownloads: boolean; serviceWorkers: "block" }): Promise<{
      newPage(): Promise<DriverPage>;
    }>;
    close(): Promise<void>;
  }>;
};

export type LaunchOptions = {
  // The adapter's own hosts (`AtsAdapter.hosts`).
  hosts: readonly string[];
  // The installed Chromium; playwright-core's own lookup when absent.
  executablePath?: string;
  stepTimeoutMs?: number;
};

export async function launchFormDriver(
  options: LaunchOptions,
  launcher: BrowserLauncher = chromium,
): Promise<FormDriver> {
  const browser = await launcher.launch({
    headless: true,
    ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
  });
  try {
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
    const page = await context.newPage();
    return createPlaywrightDriver({
      page,
      hosts: options.hosts,
      ...(options.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: options.stepTimeoutMs }),
      // Closing the browser closes its context and every page at once: a context close that
      // hangs can't keep a click waiting behind it.
      onClose: () => browser.close(),
    });
  } catch (error) {
    // A browser that started but couldn't open a page must not be left running.
    await browser.close().catch(() => {});
    throw error;
  }
}

// The general filler's browser (NS-316 slice 7c, ADR-0042). Its pages come from an untrusted
// career site, so every connection goes through a checking proxy started for this session alone:
// it checks the address each connection really goes to, redirect hops included, and a name can't
// rebind under an open tunnel. `<-loopback>` is named in the bypass list itself, not left to
// Playwright's own default (which an environment variable can turn off), so even 127.0.0.1 goes
// through the proxy and is refused there. WebRTC ignores an HTTP proxy, so it may only use
// proxied connections: `--webrtc-ip-handling-policy` (the switch full Chromium honours; the
// headless shell ignores it), and each session proves it before use (`webRtcHeld`). Downloads off
// and service workers blocked, as for the deterministic driver.
export const GENERIC_PROXY_BYPASS = "<-loopback>";
// A browser whose WebRTC still sends UDP around the proxy (a headless shell, or a build that
// ignores the switch). Never used: the session is closed and nothing is opened.
export class UnsafeBrowser extends Error {
  override name = "UnsafeBrowser";
}

// How long the WebRTC check lets the page gather candidates.
const WEBRTC_CHECK_MS = 3_000;

// In the page, self-contained: gathers ICE candidates against a STUN server and waits until
// gathering ends or the limit passes. Says whether it could gather at all: a page without
// WebRTC can't show the hold, so the check refuses it rather than call it held.
// The members of the page's RTCPeerConnection it uses (this package has no DOM types).
type PeerConnection = {
  createDataChannel(label: string): unknown;
  createOffer(): Promise<unknown>;
  setLocalDescription(description: unknown): Promise<void>;
  iceGatheringState: string;
  addEventListener(event: "icegatheringstatechange", listener: () => void): void;
  close(): void;
};
type PeerConstructor = new (config: { iceServers: { urls: string }[] }) => PeerConnection;

export async function gatherAgainst(arg: { stun: string; ms: number }): Promise<boolean> {
  const Peer = (globalThis as { RTCPeerConnection?: PeerConstructor }).RTCPeerConnection;
  if (Peer === undefined) return false;
  const pc = new Peer({ iceServers: [{ urls: arg.stun }] });
  try {
    pc.createDataChannel("check");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise<void>((resolve) => {
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") resolve();
      });
      setTimeout(resolve, arg.ms);
    });
  } finally {
    pc.close();
  }
  return true;
}

// Whether this browser keeps WebRTC to proxied connections: the page gathers against a STUN
// server on a local UDP port, and not one packet may reach it. Nothing leaves this machine.
export async function webRtcHeld(page: DriverPage): Promise<boolean> {
  const udp = createSocket("udp4");
  let packets = 0;
  udp.on("message", () => {
    packets++;
  });
  await new Promise<void>((resolve, reject) => {
    udp.once("error", reject);
    udp.bind(0, "127.0.0.1", () => resolve());
  });
  try {
    const gathered = await page.evaluate(gatherAgainst, {
      stun: `stun:127.0.0.1:${udp.address().port}`,
      ms: WEBRTC_CHECK_MS,
    });
    return gathered && packets === 0;
  } finally {
    await new Promise<void>((resolve) => udp.close(() => resolve()));
  }
}

// How long closing the browser may take before its process is killed (NS-343), and how long the
// kill may take before the proxy is closed regardless.
export const BROWSER_CLOSE_MS = 10_000;
export const BROWSER_KILL_MS = 5_000;

// A browser that didn't close, or a kill that didn't finish, within its limit. Its class is all a
// span records.
export class BrowserCloseTimeout extends Error {
  override name = "BrowserCloseTimeout";
}

function withinMs<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BrowserCloseTimeout(`no answer in ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// An error's class name only: never its message, which could hold a URL or page text.
function errorClass(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

const tracer = trace.getTracer("@northstar/gateways");
export const GENERIC_BROWSER_ARGS: readonly string[] = [
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

// The members of playwright-core's `chromium` the general filler uses, so a test can pass a fake.
// It launches a browser server (never `launch()`) for one reason: only a server gives Playwright's
// own `kill()`, so a browser that hangs on close can be ended (NS-343, ADR-0042 amendment). The
// server's WebSocket listens on 127.0.0.1 alone, on a port the OS picks, at Playwright's own
// unguessable path, for this session only; the session connects to it once and never shares it.
export type GenericBrowserLauncher = {
  launchServer(options: {
    headless: boolean;
    executablePath?: string;
    proxy: { server: string; bypass: string };
    args: string[];
    host: "127.0.0.1";
    port: 0;
  }): Promise<{
    wsEndpoint(): string;
    close(): Promise<void>;
    kill(): Promise<void>;
  }>;
  connect(wsEndpoint: string): Promise<{
    newContext(options: {
      acceptDownloads: boolean;
      serviceWorkers: "block";
    }): Promise<GuardContext & { newPage(): Promise<DriverPage> }>;
  }>;
};

export type GenericBrowserOptions = {
  executablePath?: string;
  // The proxy's own address rule: `packages/sources`' `isPublicAddress`, bound by the worker.
  isPublicAddress(address: string): boolean;
  // A test's stand-ins for the proxy's name lookup and outgoing connection. The proxy itself is
  // always the checking proxy: no caller can hand the browser another one.
  proxyPorts?: Pick<CheckingProxyOptions, "lookup" | "connect">;
};

// One browser session behind its own checking proxy. `close` ends the browser, then the proxy.
export type GenericBrowser = {
  context: GuardContext & { newPage(): Promise<DriverPage> };
  page: DriverPage;
  proxy: CheckingProxy;
  close(): Promise<void>;
};

export function launchGenericBrowser(
  options: GenericBrowserOptions,
  launcher: GenericBrowserLauncher = chromium,
): Promise<GenericBrowser> {
  return launchSession(options, launcher, () =>
    startCheckingProxy({ ...options.proxyPorts, isPublicAddress: options.isPublicAddress }),
  );
}

// The session itself, with the proxy's start as a parameter so this package's own tests can watch
// the order of every step. Not exported from the package: outside it, the proxy is always the
// checking proxy.
export async function launchSession(
  options: Pick<GenericBrowserOptions, "executablePath">,
  launcher: GenericBrowserLauncher,
  startProxy: () => Promise<CheckingProxy>,
  checkWebRtc: (page: DriverPage) => Promise<boolean> = webRtcHeld,
): Promise<GenericBrowser> {
  // The proxy first: a browser must never start without it. One that won't start means no
  // submission (ADR-0042's consequences).
  const proxy = await startProxy();
  let server: Awaited<ReturnType<GenericBrowserLauncher["launchServer"]>> | null = null;
  try {
    server = await launcher.launchServer({
      headless: true,
      ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      proxy: { server: proxy.url, bypass: GENERIC_PROXY_BYPASS },
      args: [...GENERIC_BROWSER_ARGS],
      // Loopback only, on a port the OS picks: never another interface (ADR-0042 amendment).
      host: "127.0.0.1",
      port: 0,
    });
    const browser = await launcher.connect(server.wsEndpoint());
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
    const page = await context.newPage();
    // Before any site is opened: a browser that lets WebRTC around the proxy is never used.
    if (!(await checkWebRtc(page))) {
      throw new UnsafeBrowser("WebRTC isn't held to the checking proxy in this browser");
    }
    const started = server;
    let closed = false;
    return {
      context,
      page,
      proxy,
      async close() {
        if (closed) return;
        closed = true;
        await closeSession(started, proxy);
      },
    };
  } catch (error) {
    // Nothing is left running: a browser that started is killed, and the proxy closed.
    await server?.kill().catch(() => {});
    await proxy.close().catch(() => {});
    throw error;
  }
}

// Closes one session: the browser, then the proxy. A browser that won't close within
// BROWSER_CLOSE_MS is killed through Playwright's own handle (never a shell command), so no stuck
// Chromium is left in the worker; the proxy closes whatever happened. Its span holds the outcome
// and error classes only, never a URL, endpoint or page data.
async function closeSession(
  server: Awaited<ReturnType<GenericBrowserLauncher["launchServer"]>>,
  proxy: CheckingProxy,
): Promise<void> {
  await tracer.startActiveSpan("apply.browser_close", async (span) => {
    let outcome: "closed" | "killed" | "kill_failed" = "closed";
    try {
      try {
        await withinMs(BROWSER_CLOSE_MS, server.close());
      } catch (error) {
        span.setAttribute("northstar.browser_close.error", errorClass(error));
        try {
          await withinMs(BROWSER_KILL_MS, server.kill());
          outcome = "killed";
        } catch (killError) {
          outcome = "kill_failed";
          span.setAttribute("northstar.browser_close.kill_error", errorClass(killError));
          span.setStatus({ code: SpanStatusCode.ERROR, message: errorClass(killError) });
        }
      }
    } finally {
      span.setAttribute("northstar.browser_close.outcome", outcome);
      try {
        await proxy.close();
      } finally {
        span.end();
      }
    }
  });
}

export type GenericLaunchOptions = Omit<GenericBrowserOptions, "isPublicAddress"> & {
  // The apply URL's host: the only one the page may navigate to.
  host: string;
  // The driver's own guard and, through `isPublicAddress`, the proxy's rule: one source for both.
  checks: AddressChecks;
  stepTimeoutMs?: number;
};

// The general filler's driver for one submission: the session above, with the driver's own guard
// on its context as well (defence in depth, ADR-0042 item 6). Its `close()` ends both.
export async function launchGenericDriver(
  options: GenericLaunchOptions,
  launcher: GenericBrowserLauncher = chromium,
): Promise<GenericFormDriver> {
  const session = await launchGenericBrowser(
    {
      ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      ...(options.proxyPorts === undefined ? {} : { proxyPorts: options.proxyPorts }),
      isPublicAddress: (address) => options.checks.isPublicAddress(address),
    },
    launcher,
  );
  try {
    return createGenericDriver({
      page: session.page,
      context: session.context,
      host: options.host,
      checks: options.checks,
      ...(options.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: options.stepTimeoutMs }),
      onClose: () => session.close(),
    });
  } catch (error) {
    // The driver's own error is the one that matters; a close that fails can't hide it.
    await session.close().catch(() => {});
    throw error;
  }
}
