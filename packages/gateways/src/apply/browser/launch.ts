import { createSocket } from "node:dgram";
import type { NetworkSignal, PushLiveCheck, SiteAnswer } from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import {
  chromium,
  type Frame,
  type Page,
  type Request,
  type Response,
  type Route,
} from "playwright-core";
import { offerVerification, type Puzzle } from "../../verification.js";
import type { OraclePage } from "../accounts/oracle-site.js";
import type { WorkdayPage } from "../accounts/workday-site.js";
import type { FormDriver } from "../driver.js";
import type { GenericFormDriver } from "../generic-driver.js";
import {
  type CheckingProxy,
  type CheckingProxyOptions,
  startCheckingProxy,
} from "./checking-proxy.js";
import { createPlaywrightDriver, type DriverPage, type DriverRoute } from "./driver.js";
import {
  type AddressChecks,
  createGenericDriver,
  type GuardContext,
  isHcaptchaService,
  LEVER_HOST,
} from "./generic-browser.js";
import { ashbySiteAnswer } from "./site-answer.js";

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
  // Told when the browser was left running (the general filler's rule, NS-346): it didn't close
  // within BROWSER_CLOSE_MS, or its close failed. The error's class only (the robustness pass's
  // wording sweep, 2026-12-10): before, a Greenhouse browser that wouldn't close left no trace.
  onLeftRunning?: (errorClass: string) => void | Promise<void>;
};

// A 307 or 308 can otherwise replay the POST body at another destination
// without a second Playwright route callback. Only called for the guarded
// embed POST after the press. Never pass a redirect back to Chromium.
export async function forwardEmbedPost(input: DriverRoute): Promise<void> {
  const route = input as Route;
  try {
    const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 30_000 });
    try {
      if (response.status() >= 300 && response.status() < 400) await route.abort("blockedbyclient");
      else await route.fulfill({ response });
    } finally {
      await response.dispose();
    }
  } catch {
    await route.abort("failed").catch(() => {});
  }
}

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
      forwardEmbedPost,
      hosts: options.hosts,
      ...(options.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: options.stepTimeoutMs }),
      // Closing the browser closes its context and every page at once: a context close that
      // hangs can't keep a click waiting behind it. Within the general filler's limit, and a
      // browser left running is on the `apply.browser_close` span and told to the hook.
      onClose: () => closeSession(browser, null, options.onLeftRunning),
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

// How long closing the browser may take before the proxy is closed regardless.
export const BROWSER_CLOSE_MS = 10_000;

// A browser that didn't close within its limit. Its class is all a span records.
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

// The general filler's page: the form driver's members and, on the same page, the ones Workday's
// account steps use (NS-322 slice 3d-2b). A real Playwright page has both.
export type GenericPage = DriverPage & WorkdayPage;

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
    }): Promise<GuardContext & { newPage(): Promise<GenericPage> }>;
    close(): Promise<void>;
  }>;
};

export type GenericBrowserOptions = {
  executablePath?: string;
  // The proxy's own address rule: `packages/sources`' `isPublicAddress`, bound by the worker.
  isPublicAddress(address: string): boolean;
  // A test's stand-ins for the proxy's name lookup and outgoing connection. The proxy itself is
  // always the checking proxy: no caller can hand the browser another one.
  proxyPorts?: Pick<CheckingProxyOptions, "lookup" | "connect">;
  // A real window instead of headless (NS-597, ADR-0098). Only `launchGenericDriver` sets it, for
  // a send on hosted Lever. The proxy, the arguments, the context and the WebRTC check are the
  // same either way: Northstar adds no flag, script or user agent of its own. A browser with a
  // window reports itself as one, and still as automated.
  visible?: boolean;
  // Told when the browser was left running (it didn't close within BROWSER_CLOSE_MS, or its close
  // failed), with the error's class only (NS-346, #678): the worker makes it a "Needs your
  // attention" item, since a worker restart is what clears it. It runs after the proxy closed, so
  // it can never hold the browser's network open; a hook that hangs is given up after the same limit.
  onLeftRunning?: (errorClass: string) => void | Promise<void>;
};

// One browser session behind its own checking proxy. `close` ends the browser, then the proxy.
export type GenericBrowser = {
  context: GuardContext & { newPage(): Promise<GenericPage> };
  page: GenericPage;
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
  options: Pick<GenericBrowserOptions, "executablePath" | "onLeftRunning" | "visible">,
  launcher: GenericBrowserLauncher,
  startProxy: () => Promise<CheckingProxy>,
  checkWebRtc: (page: DriverPage) => Promise<boolean> = webRtcHeld,
): Promise<GenericBrowser> {
  // The proxy first: a browser must never start without it. One that won't start means no
  // submission (ADR-0042's consequences).
  const proxy = await startProxy();
  let browser: Awaited<ReturnType<GenericBrowserLauncher["launch"]>> | null = null;
  try {
    browser = await launcher.launch({
      headless: options.visible !== true,
      ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      proxy: { server: proxy.url, bypass: GENERIC_PROXY_BYPASS },
      args: [...GENERIC_BROWSER_ARGS],
    });
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
    const page = await context.newPage();
    // Before any site is opened: a browser that lets WebRTC around the proxy is never used.
    if (!(await checkWebRtc(page))) {
      throw new UnsafeBrowser("WebRTC isn't held to the checking proxy in this browser");
    }
    const started = browser;
    let closed = false;
    return {
      context,
      page,
      proxy,
      async close() {
        if (closed) return;
        closed = true;
        await closeSession(started, proxy, options.onLeftRunning);
      },
    };
  } catch (error) {
    // Nothing is left running: a browser that started, and the proxy, are both closed, through the
    // session's own close (the same limit, and a browser left running shows on its span).
    if (browser !== null) {
      await closeSession(browser, proxy, options.onLeftRunning).catch(() => {});
    } else await proxy.close().catch(() => {});
    throw error;
  }
}

// Closes one session: the browser, then the proxy, whatever happened. A general-filler browser
// that won't close within BROWSER_CLOSE_MS (or whose close fails) is left behind, cut off from the
// network since its only way out was the proxy. Playwright's `launch()` gives no process handle to kill it, and a
// browser server's endpoint can be found and driven by any local process (NS-343, #667), so it is
// recorded instead: the `apply.browser_close` span holds the outcome and error classes only, never
// a URL or page data, and is marked an error so it shows in the dashboards.
// The deterministic driver's browser (`launchFormDriver`) has no proxy: `proxy` is null there.
async function closeSession(
  browser: { close(): Promise<void> },
  proxy: CheckingProxy | null,
  onLeftRunning?: GenericBrowserOptions["onLeftRunning"],
) {
  await tracer.startActiveSpan("apply.browser_close", async (span) => {
    let outcome: "closed" | "left_running" = "closed";
    let leftBy: string | null = null;
    try {
      await withinMs(BROWSER_CLOSE_MS, browser.close());
    } catch (error) {
      outcome = "left_running";
      leftBy = errorClass(error);
      span.setAttribute("northstar.browser_close.error", leftBy);
      span.setStatus({ code: SpanStatusCode.ERROR, message: leftBy });
    }
    span.setAttribute("northstar.browser_close.outcome", outcome);
    try {
      // The proxy first, so a browser left running loses its network at once, whatever the hook
      // does next (NS-346 review).
      await proxy?.close();
    } finally {
      try {
        // Since NS-346 (options 1 + 4) the browser stays until the worker restarts; the hook makes
        // that visible beyond the span, with the error's class only. Its own failure goes on the
        // span, and a hook that hangs is given up after the same limit.
        if (leftBy !== null && onLeftRunning !== undefined) {
          const told = leftBy;
          try {
            await withinMs(
              BROWSER_CLOSE_MS,
              Promise.resolve().then(() => onLeftRunning(told)),
            );
          } catch (hookError) {
            span.setAttribute("northstar.browser_close.report_error", errorClass(hookError));
          }
        }
      } finally {
        span.end();
      }
    }
  });
}

export type GenericLaunchOptions = Omit<GenericBrowserOptions, "isPublicAddress" | "visible"> & {
  verification?: {
    candidateId: string;
    applicationId: string;
    // Told once a check is offered to Paul in the app (NS-602 item 1), so the worker can push at
    // once. Only the check's kind: never the site, the puzzle or a code. Fire and forget: never
    // awaited, and a throw or rejection is dropped, so it can't slow or stop the check.
    onLive?: (check: PushLiveCheck) => unknown;
  };
  // Paul's setting (NS-597, ADR-0098): open a real window where a person may have to answer the
  // site's check. It asks only; `visibleFor` decides.
  visibleCheck?: boolean;
  // The apply URL's host: the only one the page may navigate to.
  host: string;
  // The driver's own guard and, through `isPublicAddress`, the proxy's rule: one source for both.
  checks: AddressChecks;
  stepTimeoutMs?: number;
};

// What the network said about the submit POSTs, as one code for the span (NS-549, ADR-0088):
// `unknown` when no submit request went out or none answered, `ok` when every answer was a 2xx and
// none failed, else `failed`. Statuses are kept as distinct codes, so a second request still
// unanswered when the observer finishes doesn't change `ok`. A signal for traces only: the
// gateway's receipt check never reads it.
export function networkSignalOf(submit: {
  requests: number;
  statuses: readonly number[];
  failed: number;
}): NetworkSignal {
  if (submit.requests === 0 || (submit.statuses.length === 0 && submit.failed === 0)) {
    return "unknown";
  }
  const all2xx = submit.statuses.every((s) => s >= 200 && s < 300);
  return all2xx && submit.failed === 0 && submit.statuses.length > 0 ? "ok" : "failed";
}

// The general filler's driver for one submission: the session above, with the driver's own guard
// on its context as well (defence in depth, ADR-0042 item 6). Its `close()` ends both.
// Post-click evidence only. An Ashby POST may be telemetry or an upload, so even a 2xx here
// cannot replace the gateway's receipt check. Keep no URLs, headers, payloads or response bodies.
export function observeAshbyPosts(page: Pick<Page, "on" | "off">) {
  let requests = 0;
  let responses = 0;
  let failures = 0;
  const statuses = new Set<number>();
  const matching = new WeakSet<Request>();
  const submissions = new WeakSet<Request>();
  const operations = new Map<string, number>();
  let submitRequests = 0;
  let submitFailures = 0;
  const submitStatuses = new Set<number>();
  const results = new Set<string>();
  const reads: Promise<void>[] = [];
  const onRequest = (request: Request) => {
    const url = URL.parse(request.url());
    if (
      request.method() !== "POST" ||
      url?.protocol !== "https:" ||
      (url.hostname !== "jobs.ashbyhq.com" && url.hostname !== "api.ashbyhq.com")
    )
      return;
    matching.add(request);
    requests++;
    const operation = ashbyPostOperation(url, request);
    operations.set(operation, (operations.get(operation) ?? 0) + 1);
    if (operation === "application_submit") {
      submissions.add(request);
      submitRequests++;
    }
  };
  const onResponse = (response: Response) => {
    if (!matching.has(response.request())) return;
    responses++;
    if (statuses.size < 16) statuses.add(response.status());
    if (submissions.has(response.request())) {
      if (submitStatuses.size < 16) submitStatuses.add(response.status());
      if (reads.length < 4)
        reads.push(
          ashbySubmitResult(response).then((result) => {
            results.add(result);
          }),
        );
    }
  };
  const onFailure = (request: Request) => {
    if (matching.has(request)) failures++;
    if (submissions.has(request)) submitFailures++;
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onFailure);
  return {
    // Ends the watch and answers Ashby's answer as one fixed code (NS-562), for the page.
    async finish(): Promise<SiteAnswer> {
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfailed", onFailure);
      if (reads.length > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            Promise.allSettled(reads),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 500);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      // The span gets one code only, never a URL, status line or body (ADR-0088 item 5).
      trace.getActiveSpan()?.setAttribute(
        "northstar.apply.network_signal",
        networkSignalOf({
          requests: submitRequests,
          statuses: [...submitStatuses],
          failed: submitFailures,
        }),
      );
      console.log(
        JSON.stringify({
          msg: "Ashby post-click network",
          requests,
          responses,
          failures,
          statuses: [...statuses],
          submitRequests,
          submitStatuses: [...submitStatuses],
          submitResults: [...results],
          operations: Object.fromEntries(operations),
        }),
      );
      return ashbySiteAnswer({
        submitRequests,
        answered: submitStatuses.size > 0,
        results: [...results],
      });
    },
  };
}

function ashbyPostOperation(url: URL, request: Request): string {
  if (url.hostname === "api.ashbyhq.com") {
    return url.pathname === "/applicationForm.submit" ? "application_submit" : "unrecognized";
  }
  if (url.pathname !== "/api/non-user-graphql") return "unrecognized";
  const name = "ApiSubmitMultipleFormsAction";
  const classify = (operation: unknown): string => {
    switch (operation) {
      case name:
        return "application_submit";
      case "ApiSetFormValue":
        return "field_update";
      case "ApiCreateFileUploadHandle":
        return "file_upload_setup";
      case "ApiSetFormValueToFile":
        return "file_attachment";
      case "ApiGetConsent":
      case "ApiRecordCookieConsent":
        return "consent";
      default:
        return "unrecognized";
    }
  };
  const fromUrl = classify(url.searchParams.get("op"));
  if (fromUrl !== "unrecognized") return fromUrl;
  const body = request.postData();
  if (!body || body.length > 64 * 1024) return "unrecognized";
  try {
    const payload = JSON.parse(body);
    const fromOp = classify(payload?.operationName);
    if (fromOp !== "unrecognized") return fromOp;
    if (typeof payload?.query === "string") {
      const match = /^\s*mutation\s+([A-Za-z0-9_]+)\s*[({]/.exec(payload.query);
      if (match?.[1]) return classify(match[1]);
    }
    return "unrecognized";
  } catch {
    return "unrecognized";
  }
}

const ALLOWED_ENCODINGS = new Set(["", "identity", "gzip", "br", "deflate"]);

async function ashbySubmitResult(response: Response): Promise<string> {
  try {
    const headers = response.headers();
    const contentType = headers["content-type"]?.toLowerCase() ?? "";
    const encoding = (headers["content-encoding"] ?? "").toLowerCase().trim();
    const rawLength = headers["content-length"];
    const length = rawLength === undefined ? null : Number(rawLength);
    if (
      !contentType.startsWith("application/json") ||
      !ALLOWED_ENCODINGS.has(encoding) ||
      (length !== null && (!Number.isInteger(length) || length <= 0 || length > 64 * 1024))
    )
      return "body_unavailable";
    const bytes = await response.body();
    if (bytes.length === 0 || bytes.length > 64 * 1024) return "body_unavailable";
    const body = JSON.parse(bytes.toString("utf8"));
    if (Array.isArray(body?.errors) && body.errors.length > 0) return "graphql_error";
    const result = body?.data?.submitMultipleFormsAction;
    if (result?.messages?.blockMessageForCandidateHtml) return "application_blocked";
    if (body?.success === false) return "api_error";
    if (result?.applicationFormResult?.__typename === "FormRender") return "form_returned";
    if (body?.success === true || result?.applicationFormResult?.__typename === "FormSubmitSuccess")
      return "success_reported";
    return "body_unclassified";
  } catch {
    return "body_unavailable";
  }
}

export async function waitForAshbyAttachment(page: Page, timeout: number): Promise<boolean> {
  let setupSeen = false;
  let setupStatus: number | undefined;
  const onSetupResponse = (response: Response) => {
    const request = response.request();
    const url = URL.parse(request.url());
    if (
      request.method() === "POST" &&
      url?.origin === "https://jobs.ashbyhq.com" &&
      ashbyPostOperation(url, request) === "file_upload_setup"
    ) {
      setupSeen = true;
      setupStatus = response.status();
    }
  };
  const onSetupFailed = (request: Request) => {
    const url = URL.parse(request.url());
    if (
      request.method() === "POST" &&
      url?.origin === "https://jobs.ashbyhq.com" &&
      ashbyPostOperation(url, request) === "file_upload_setup"
    ) {
      setupSeen = true;
    }
  };
  const report = (result: string, status?: number) => {
    console.log(
      JSON.stringify({
        msg: "Ashby file attachment",
        setupSeen,
        ...(setupStatus === undefined ? {} : { setupStatus }),
        result,
        ...(status === undefined ? {} : { status }),
      }),
    );
  };
  page.on("response", onSetupResponse);
  page.on("requestfailed", onSetupFailed);
  try {
    const request = await page.waitForEvent("requestfinished", {
      timeout,
      predicate: (request) => {
        const url = URL.parse(request.url());
        return (
          request.method() === "POST" &&
          url?.origin === "https://jobs.ashbyhq.com" &&
          ashbyPostOperation(url, request) === "file_attachment"
        );
      },
    });
    const response = await request.response();
    if (!response?.ok()) {
      report(response ? "http_error" : "no_response", response?.status());
      return false;
    }
    const result = await ashbySubmitResult(response);
    report(result, response.status());
    return result !== "graphql_error" && result !== "api_error";
  } catch (error) {
    report(error instanceof Error && error.name === "TimeoutError" ? "timed_out" : "browser_error");
    return false;
  } finally {
    page.off("response", onSetupResponse);
    page.off("requestfailed", onSetupFailed);
  }
}

// Whether this launch opens a real window (NS-597, ADR-0098): only when Paul's setting asks, the
// launch is bound to one application (so never a page read) and the host is hosted Lever, where
// the driver's guard lets one form POST out and no more, whoever presses. Ashby has a check a person
// answers too, but its form is sent by the page's own requests, which that guard doesn't count:
// it stays headless. `fill-only` binds an application too; it stays headless because the worker
// never passes it `visibleCheck`. Everything else stays headless.
export function visibleFor(
  options: Pick<GenericLaunchOptions, "visibleCheck" | "verification" | "host">,
): boolean {
  return (
    options.visibleCheck === true &&
    options.verification !== undefined &&
    options.host === LEVER_HOST
  );
}

export async function launchGenericDriver(
  options: GenericLaunchOptions,
  launcher: GenericBrowserLauncher = chromium,
): Promise<GenericFormDriver> {
  const visible = visibleFor(options);
  const session = await launchGenericBrowser(
    {
      ...(visible && { visible: true }),
      ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      ...(options.proxyPorts === undefined ? {} : { proxyPorts: options.proxyPorts }),
      ...(options.onLeftRunning === undefined ? {} : { onLeftRunning: options.onLeftRunning }),
      isPublicAddress: (address) => options.checks.isPublicAddress(address),
    },
    launcher,
  );
  try {
    // In a window a person's click could open the machine's own file picker (NS-597). A listener
    // keeps it from showing; the driver uploads from memory and never needs it.
    if (visible)
      (session.page as unknown as Partial<Pick<Page, "on">>).on?.("filechooser", () => {});
    // A routed real Chromium still exposes the event API. Lightweight unit-test pages do not.
    // Launcher identity would silently omit attachment/submit evidence in browser regressions.
    const eventPage = session.page as unknown as Partial<Pick<Page, "on" | "off" | "waitForEvent">>;
    const observesRequests =
      typeof eventPage.on === "function" &&
      typeof eventPage.off === "function" &&
      typeof eventPage.waitForEvent === "function";
    return createGenericDriver({
      page: session.page,
      context: session.context,
      host: options.host,
      checks: options.checks,
      ...(options.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: options.stepTimeoutMs }),
      ...(visible && { visible: true }),
      onClose: () => session.close(),
      accountPage: session.page,
      oraclePage: session.page as unknown as OraclePage,
      ...(observesRequests && {
        ...(options.verification &&
          Object.hasOwn(LIVE_CHECKS, options.host) && {
            verifyChallenge: liveVerification(
              session.page as Page,
              options.verification,
              options.host as LiveCheckHost,
            ),
          }),
        observeAshbyPosts: () => observeAshbyPosts(session.page as Page),
        waitForAshbyAttachment: (timeout) => waitForAshbyAttachment(session.page as Page, timeout),
      }),
    });
  } catch (error) {
    // The driver's own error is the one that matters; a close that fails can't hide it.
    await session.close().catch(() => {});
    throw error;
  }
}

// Whether a URL is the named one of hCaptcha's own frames (`#frame=<name>` on its service).
const hcaptchaFrame = (url: string, name: string): boolean =>
  isHcaptchaService(url) && new URLSearchParams(new URL(url).hash.slice(1)).get("frame") === name;

// The sites whose check a person can pass in the app, and which frame is that check's puzzle.
// hCaptcha keeps other, hidden frames on the page: only the one named as its challenge counts.
// `inside`: a frame of the provider's own that may hold the puzzle. hCaptcha keeps its frames in
// "enclave" frames (NS-563, read from Lever's live page), so its puzzle is an enclave's child.
const LIVE_CHECKS = {
  "jobs.ashbyhq.com": {
    site: "Ashby",
    emailCode: true,
    isPuzzle: (url: string) =>
      /^https:\/\/(?:www\.)?(?:google\.com|recaptcha\.net)\/recaptcha\/(?:api2|enterprise)\/bframe(?:[/?#]|$)/.test(
        url,
      ),
    inside: null,
  },
  [LEVER_HOST]: {
    site: "Lever",
    emailCode: false,
    isPuzzle: (url: string) => hcaptchaFrame(url, "challenge"),
    inside: (url: string) => hcaptchaFrame(url, "enclave"),
  },
} as const;
type LiveCheckHost = keyof typeof LIVE_CHECKS;

// An area of a document's own viewport, in CSS pixels.
type Area = { left: number; top: number; width: number; height: number };

// Runs in the document that holds a frame's element: whether a person is shown that frame there,
// and where. With no `area` the element is the puzzle's own frame: a puzzle's size, wholly in view,
// every ancestor plainly visible and nothing over it. With an `area` (the puzzle's place inside
// this frame) the element is the provider's frame around the puzzle, judged over that area alone.
function frameInFront(
  node: { getBoundingClientRect(): Area & { right: number; bottom: number } },
  area: Area | null,
): Area | null {
  type Ancestor = { parentElement: Ancestor | null };
  const { innerWidth, innerHeight, document, getComputedStyle } = globalThis as unknown as {
    innerWidth: number;
    innerHeight: number;
    document: { elementFromPoint: (x: number, y: number) => unknown };
    getComputedStyle: (node: Ancestor) => Record<string, string>;
  };
  const rect = node.getBoundingClientRect();
  if (
    area === null &&
    (rect.width < 100 || rect.width > 720 || rect.height < 80 || rect.height > 850)
  )
    return null;
  const edge = node as unknown as {
    clientLeft: number;
    clientTop: number;
    clientWidth: number;
    clientHeight: number;
  };
  if (area !== null) {
    // The puzzle's place is mapped through this frame's own box: padding, or a size the page
    // scaled, would put the checked area somewhere other than where the puzzle is drawn.
    const own = getComputedStyle(node as unknown as Ancestor);
    const padded = ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"].some(
      (side) => own[side] !== "0px",
    );
    if (
      padded ||
      Math.abs(rect.width - edge.clientWidth - 2 * edge.clientLeft) > 1 ||
      Math.abs(rect.height - edge.clientHeight - 2 * edge.clientTop) > 1
    )
      return null;
  }
  const box =
    area === null
      ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      : {
          left: rect.left + edge.clientLeft + area.left,
          top: rect.top + edge.clientTop + area.top,
          width: area.width,
          height: area.height,
        };
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  if (box.left < 0 || box.top < 0 || right > innerWidth || bottom > innerHeight) return null;
  // The puzzle's area must lie inside the frame that holds it.
  if (box.left < rect.left || box.top < rect.top || right > rect.right || bottom > rect.bottom)
    return null;
  for (let el: Ancestor | null = node as unknown as Ancestor; el; el = el.parentElement) {
    const css = getComputedStyle(el);
    if (
      css.visibility !== "visible" ||
      css.opacity !== "1" ||
      css.filter !== "none" ||
      css.pointerEvents === "none"
    )
      return null;
  }
  for (let i = 1; i < 10; i++)
    for (let j = 1; j < 10; j++) {
      if (
        document.elementFromPoint(
          box.left + (box.width * i) / 10,
          box.top + (box.height * j) / 10,
        ) !== node
      )
        return null;
    }
  return box;
}

// The site's puzzle frames on a page, and the one a person is shown (NS-563). A puzzle frame is a
// direct child of the page, or of the provider's own frame that is one. It only looks: nothing here
// clicks, types or reads what a puzzle asks.
export function livePuzzle(page: Page, host: LiveCheckHost) {
  const check = LIVE_CHECKS[host];
  const main = () => page.mainFrame();
  const nested = (frame: Frame): boolean => {
    const holder = frame.parentFrame();
    return (
      check.inside !== null &&
      holder !== null &&
      holder !== main() &&
      holder.parentFrame() === main() &&
      check.inside(holder.url())
    );
  };
  const frames = () =>
    page
      .frames()
      .filter(
        (frame) => check.isPuzzle(frame.url()) && (frame.parentFrame() === main() || nested(frame)),
      );
  // In its own document, and for a nested one its holder's too: nothing over the puzzle in either.
  const shown = async (frame: Frame): Promise<boolean> => {
    try {
      const element = await frame.frameElement();
      const inner = await element.evaluate(frameInFront, null).finally(() => element.dispose());
      if (inner === null) return false;
      if (frame.parentFrame() === main()) return true;
      const holder = frame.parentFrame();
      if (holder === null || !nested(frame)) return false;
      const around = await holder.frameElement();
      return (await around.evaluate(frameInFront, inner).finally(() => around.dispose())) !== null;
    } catch {
      // A frame that left while it was read is not shown.
      return false;
    }
  };
  // The one puzzle a person is shown, or null: none, or more than one, is never guessed at. Where
  // the provider nests nothing, the page must hold exactly one puzzle frame, as before NS-563.
  const one = async (): Promise<Frame | null> => {
    const all = frames();
    if (check.inside === null && all.length !== 1) return null;
    // Directly on the page there is still at most one, shown or not.
    if (all.filter((frame) => frame.parentFrame() === main()).length > 1) return null;
    const front: Frame[] = [];
    for (const frame of all) if (await shown(frame)) front.push(frame);
    const [only] = front;
    return front.length === 1 && only ? only : null;
  };
  return { frames, one };
}

// Tells the binding's `onLive` a check is offered now (NS-602 item 1), without waiting for it and
// without letting it throw into the check.
export function announceLive(
  binding: NonNullable<GenericLaunchOptions["verification"]>,
  check: PushLiveCheck,
): void {
  const hook = binding.onLive;
  if (hook === undefined) return;
  try {
    void Promise.resolve(hook(check)).catch(() => undefined);
  } catch {
    // A hook that throws at once changes nothing: the check is already offered.
  }
}

// APPLY-006. A user can point at the current challenge only. Never inspect the
// answer, follow a supplied URL or fall back to clicks on the application page.
export function liveVerification(
  page: Page,
  binding: NonNullable<GenericLaunchOptions["verification"]>,
  host: LiveCheckHost,
  duration = 120000,
) {
  const check = LIVE_CHECKS[host];
  const puzzle = livePuzzle(page, host);
  return async (active: () => boolean, kind: "captcha" | "mfa", deadline: number) => {
    const expiresAt = Math.min(deadline, Date.now() + duration);
    const live = () =>
      active() &&
      !page.isClosed() &&
      Date.now() < expiresAt &&
      new URL(page.url()).origin === `https://${host}`;
    if (kind === "mfa") {
      return check.emailCode ? emailVerification(page, binding, live, expiresAt) : undefined;
    }
    // The provider can mount its frame and fade the overlay in after the first signal.
    const readyBy = Math.min(expiresAt, Date.now() + 5000);
    let found = await puzzle.one();
    while (live() && found === null && Date.now() < readyBy) {
      await page.waitForTimeout(100);
      found = await puzzle.one();
    }
    if (!live() || found === null) return;
    const frame = found;
    const holder = frame.parentFrame();
    const element = await frame.frameElement();
    let moved = false;
    const navigation = (changed: Frame) => {
      if (changed === frame || changed === holder || changed === page.mainFrame()) moved = true;
    };
    page.on("framenavigated", navigation);
    const currentFrame = () => live() && !moved && !frame.isDetached();
    // Still the one puzzle shown, with nothing over it.
    const visible = async () => currentFrame() && (await puzzle.one()) === frame;
    const picture = async () => {
      if (!(await visible())) return null;
      const image = await element.screenshot({ type: "jpeg", quality: 88, timeout: 1800 });
      return (await visible()) ? image : null;
    };
    const snapshot = (bytes: Buffer): Puzzle => ({
      image: bytes.toString("base64"),
      click: async (x, y) => {
        const current = await picture();
        if (!current) return false;
        if (!current.equals(bytes)) return snapshot(current);
        const box = await element.boundingBox();
        if (!box || !(await visible()) || !live() || moved) return false;
        // Target the document inside the provider's frame. Playwright also
        // checks that no other element in the parent intercepts the click.
        // The final user click may remove this frame immediately, so don't wait
        // for navigation inside it, and a failure once it is gone counts as
        // delivered (below). The parent driver independently waits for the receipt.
        try {
          await frame.locator("html").click({
            position: { x: x * box.width, y: y * box.height },
            timeout: 1200,
            noWaitAfter: true,
          });
        } catch (error) {
          // NS-543: the page can remove the frame in answer to this click while Playwright is
          // still finishing its own check inside it, which then times out. The frame was current
          // and passed every visibility check just before the click, so its going away answers
          // the click: say it was delivered. Any other failure is still a failed click, and
          // nothing here presses anything again or reads the receipt.
          if (frame.isDetached()) return true;
          throw error;
        }
        return true;
      },
    });
    let close: (() => void) | undefined;
    try {
      if (!(await visible())) return;
      close = await offerVerification(
        binding.candidateId,
        { kind: "captcha", applicationId: binding.applicationId, expiresAt, site: check.site },
        async () => {
          const bytes = await picture();
          if (!bytes) return null;
          return snapshot(bytes);
        },
      );
      // Offered: Paul can pass it in the app now, so the worker may push at once (NS-602).
      announceLive(binding, "captcha");
      // A brief overlay transition can fail the hit test without ending the
      // challenge. Keep the offer while it settles, with each read and click
      // still subject to the same visibility checks.
      let hiddenSince: number | undefined;
      while (currentFrame()) {
        if (await visible()) hiddenSince = undefined;
        else {
          hiddenSince ??= Date.now();
          if (Date.now() - hiddenSince >= 1200) break;
        }
        await page.waitForTimeout(200);
      }
    } finally {
      moved = true;
      close?.();
      page.off("framenavigated", navigation);
      await element.dispose().catch(() => {});
    }
  };
}

// Only a dedicated email verification dialog on the same Ashby application.
// Never target sign-in, passwords, unlabelled fields or the form's Submit button.
async function emailVerification(
  page: Page,
  binding: NonNullable<GenericLaunchOptions["verification"]>,
  live: () => boolean,
  expiresAt: number,
) {
  const dialog = page
    .locator('dialog[open], [role="dialog"]:visible')
    .filter({ has: page.getByRole("heading", { name: /^verify (?:your )?email(?: address)?$/i }) });
  const field = dialog.locator(
    'input[autocomplete="one-time-code"]:visible:is([type="text"],[type="tel"],[type="number"],:not([type]))',
  );
  const button = dialog.getByRole("button", {
    name: /^verify(?: email| code| email address)?$/i,
    exact: true,
  });
  let ended = false;
  const navigation = (frame: ReturnType<Page["mainFrame"]>) => {
    if (frame === page.mainFrame()) ended = true;
  };
  // Either control can have a form owner outside the dialog. Never give
  // that form the code or activate a submit button associated with it.
  const isolatedVerify = async () =>
    (await field.evaluate((node) => node.form === null && !node.hasAttribute("form"), undefined, {
      timeout: 800,
    })) &&
    (await button.evaluate(
      (node) =>
        node.tagName === "BUTTON" &&
        node.form === null &&
        !node.hasAttribute("form") &&
        !node.hasAttribute("formaction"),
      undefined,
      { timeout: 800 },
    ));
  const current = async () =>
    live() &&
    !ended &&
    (await dialog.count()) === 1 &&
    (await field.count()) === 1 &&
    (await page.locator('input[type="password"]').count()) === 0 &&
    (await button.count()) === 1 &&
    (await isolatedVerify()) &&
    (await field.isEditable({ timeout: 800 })) &&
    (await field.inputValue({ timeout: 800 })) === "" &&
    !(await dialog.getByText(/sign in|log in|password reset/i).count());
  if (!(await current())) return;
  const limit = Number(await field.getAttribute("maxlength", { timeout: 800 }));
  const digits = Number.isInteger(limit) && limit >= 4 && limit <= 8 ? limit : null;
  page.on("framenavigated", navigation);
  let close: (() => void) | undefined;
  let entering = false;
  try {
    close = await offerVerification(
      binding.candidateId,
      { kind: "code", applicationId: binding.applicationId, expiresAt, site: "Ashby" },
      async () => {
        if (entering || !(await current())) return null;
        return {
          ...(digits !== null && { digits }),
          verify: async (code) => {
            if (digits !== null && code.length !== digits) return false;
            if (entering || !(await current()) || !live() || ended) return false;
            entering = true;
            try {
              await field.fill(code, { timeout: 1200 });
              if (ended || !live()) return false;
              if ((await field.count()) === 0) return true;
              if (
                (await field.inputValue({ timeout: 800 })) !== code ||
                !(await button.isEnabled({ timeout: 800 })) ||
                !(await isolatedVerify()) ||
                ended ||
                !live()
              )
                return false;
              await button.click({ timeout: 1200 });
              return true;
            } finally {
              ended = true;
              entering = false;
            }
          },
        };
      },
    );
    // Offered: Paul can type the emailed code in the app now (NS-602).
    announceLive(binding, "email_code");
    while (live() && !ended && (entering || (await current()))) await page.waitForTimeout(350);
  } finally {
    ended = true;
    close?.();
    page.off("framenavigated", navigation);
  }
}
