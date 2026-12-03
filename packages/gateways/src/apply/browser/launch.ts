import { chromium } from "playwright-core";
import type { FormDriver } from "../driver.js";
import type { GenericFormDriver } from "../generic-driver.js";
import { type CheckingProxy, startCheckingProxy } from "./checking-proxy.js";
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
// proxied connections. Downloads off and service workers blocked, as for the deterministic driver.
export const GENERIC_PROXY_BYPASS = "<-loopback>";
export const GENERIC_BROWSER_ARGS: readonly string[] = [
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];

// The members of playwright-core's `chromium` the general filler uses, so a test can pass a fake.
export type GenericBrowserLauncher = {
  launch(options: {
    headless: boolean;
    executablePath?: string;
    proxy: { server: string; bypass: string };
    args: string[];
  }): Promise<{
    newContext(options: {
      acceptDownloads: boolean;
      serviceWorkers: "block";
    }): Promise<GuardContext & { newPage(): Promise<DriverPage> }>;
    close(): Promise<void>;
  }>;
};

export type GenericBrowserOptions = {
  executablePath?: string;
  // The proxy's own address rule: `packages/sources`' `isPublicAddress`, bound by the worker.
  isPublicAddress(address: string): boolean;
  // Starts the session's proxy; `startCheckingProxy` unless a test passes its own.
  startProxy?: () => Promise<CheckingProxy>;
};

// One browser session behind its own checking proxy. `close` ends the browser, then the proxy.
export type GenericBrowser = {
  context: GuardContext & { newPage(): Promise<DriverPage> };
  page: DriverPage;
  proxy: CheckingProxy;
  close(): Promise<void>;
};

export async function launchGenericBrowser(
  options: GenericBrowserOptions,
  launcher: GenericBrowserLauncher = chromium,
): Promise<GenericBrowser> {
  // The proxy first: a browser must never start without it. One that won't start means no
  // submission (ADR-0042's consequences).
  const proxy = await (
    options.startProxy ?? (() => startCheckingProxy({ isPublicAddress: options.isPublicAddress }))
  )();
  let browser: Awaited<ReturnType<GenericBrowserLauncher["launch"]>> | null = null;
  try {
    browser = await launcher.launch({
      headless: true,
      ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      proxy: { server: proxy.url, bypass: GENERIC_PROXY_BYPASS },
      args: [...GENERIC_BROWSER_ARGS],
    });
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
    const page = await context.newPage();
    const started = browser;
    let closed = false;
    return {
      context,
      page,
      proxy,
      async close() {
        if (closed) return;
        closed = true;
        // Closing the browser closes its context and pages at once; then nothing needs the proxy.
        await started.close().catch(() => {});
        await proxy.close();
      },
    };
  } catch (error) {
    // Nothing is left running: a browser that started, and the proxy, are both closed.
    await browser?.close().catch(() => {});
    await proxy.close().catch(() => {});
    throw error;
  }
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
      ...(options.startProxy === undefined ? {} : { startProxy: options.startProxy }),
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
    await session.close();
    throw error;
  }
}
