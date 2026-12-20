import { AsyncLocalStorage } from "node:async_hooks";
import { createSocket } from "node:dgram";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Context,
  type ContextManager,
  context,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import type { Page } from "playwright-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkdayLocator } from "../accounts/workday-site.js";
import { greenhouse } from "../adapters/greenhouse.js";
import type { CheckingProxy } from "./checking-proxy.js";
import type { DriverLocator } from "./driver.js";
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
  networkSignalOf,
  observeAshbyPosts,
  UnsafeBrowser,
  visibleFor,
  webRtcHeld,
} from "./launch.js";
import { fakePage } from "./test/page.js";

// Starting the browser (NS-142) with a fake launcher: no browser runs in these tests.

it("records only correlated Ashby POST counts, failures and status codes", async () => {
  const page = new EventEmitter();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const { finish } = observeAshbyPosts(page as unknown as Pick<Page, "on" | "off">);
    const post = {
      url: () => "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSetFormValue",
      method: () => "POST",
    };
    const failed = { url: () => "https://api.ashbyhq.com/private-path", method: () => "POST" };
    const unrelated = { url: () => "https://example.com/private-path", method: () => "POST" };
    page.emit("request", post);
    page.emit("request", failed);
    page.emit("request", unrelated);
    page.emit("response", { request: () => post, status: () => 422 });
    page.emit("response", { request: () => unrelated, status: () => 200 });
    page.emit("requestfailed", failed);
    // NS-562: no application request went out, as one fixed code for the page.
    expect(await finish()).toBe("ashby_no_application_seen");
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        msg: "Ashby post-click network",
        requests: 2,
        responses: 1,
        failures: 1,
        statuses: [422],
        submitRequests: 0,
        submitStatuses: [],
        submitResults: [],
        operations: { field_update: 1, unrecognized: 1 },
      }),
    );
    expect(page.eventNames()).toEqual([]);
  } finally {
    log.mockRestore();
  }
});

// A context manager over Node's AsyncLocalStorage (as refuse.test.ts's), so a span stays active
// across the observer's awaits: the package has no OpenTelemetry context manager of its own.
class StoreContextManager implements ContextManager {
  private store = new AsyncLocalStorage<Context>();
  active(): Context {
    return this.store.getStore() ?? ROOT_CONTEXT;
  }
  with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
    ctx: Context,
    fn: F,
    thisArg?: ThisParameterType<F>,
    ...args: A
  ): ReturnType<F> {
    return this.store.run(ctx, () => fn.call(thisArg, ...args));
  }
  bind<T>(_ctx: Context, target: T): T {
    return target;
  }
  enable(): this {
    return this;
  }
  disable(): this {
    return this;
  }
}

describe("the Ashby observer's network signal on the active span (NS-549, ADR-0088)", () => {
  const submit = {
    url: () => "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitMultipleFormsAction",
    method: () => "POST",
  };
  // Runs the observer inside an active span and returns only that span's attributes.
  const observed = async (emit: (page: EventEmitter) => void) => {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    context.setGlobalContextManager(new StoreContextManager());
    try {
      await provider.getTracer("test").startActiveSpan("apply.submit", async (span) => {
        const page = new EventEmitter();
        const { finish } = observeAshbyPosts(page as unknown as Pick<Page, "on" | "off">);
        emit(page);
        await finish();
        span.end();
      });
      return exporter.getFinishedSpans()[0]?.attributes;
    } finally {
      context.disable();
      log.mockRestore();
    }
  };

  it("names a submit request answered with a 2xx as ok, and puts nothing else on the span", async () => {
    const body = Buffer.from(JSON.stringify({ data: {} }));
    const attributes = await observed((page) => {
      page.emit("request", submit);
      page.emit("response", {
        request: () => submit,
        status: () => 200,
        headers: () => ({
          "content-type": "application/json",
          "content-length": String(body.length),
        }),
        body: async () => body,
      });
    });
    expect(attributes).toEqual({ "northstar.apply.network_signal": "ok" });
  });

  it("names a submit request that failed as failed", async () => {
    const attributes = await observed((page) => {
      page.emit("request", submit);
      page.emit("requestfailed", submit);
    });
    expect(attributes).toEqual({ "northstar.apply.network_signal": "failed" });
  });

  it("names a click that sent no submit request as unknown", async () => {
    const attributes = await observed(() => {});
    expect(attributes).toEqual({ "northstar.apply.network_signal": "unknown" });
  });
});

it("reports a hosted submission error hidden inside HTTP 200 without logging its text", async () => {
  const page = new EventEmitter();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const { finish } = observeAshbyPosts(page as unknown as Pick<Page, "on" | "off">);
    const submit = {
      url: () => "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitMultipleFormsAction",
      method: () => "POST",
    };
    const body = Buffer.from(JSON.stringify({ errors: [{ message: "private error details" }] }));
    page.emit("request", submit);
    page.emit("response", {
      request: () => submit,
      status: () => 200,
      headers: () => ({
        "content-type": "application/json",
        "content-length": String(body.length),
      }),
      body: async () => body,
    });
    // NS-562: Ashby's error as one fixed code, never its text.
    expect(await finish()).toBe("ashby_error");
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        msg: "Ashby post-click network",
        requests: 1,
        responses: 1,
        failures: 0,
        statuses: [200],
        submitRequests: 1,
        submitStatuses: [200],
        submitResults: ["graphql_error"],
        operations: { application_submit: 1 },
      }),
    );
  } finally {
    log.mockRestore();
  }
});

it("classifies a compressed chunked Ashby submission response without logging its text", async () => {
  const page = new EventEmitter();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const { finish } = observeAshbyPosts(page as unknown as Pick<Page, "on" | "off">);
    const submit = {
      url: () => "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitMultipleFormsAction",
      method: () => "POST",
    };
    const body = Buffer.from(
      JSON.stringify({
        data: {
          submitMultipleFormsAction: {
            applicationFormResult: { __typename: "FormSubmitSuccess" },
          },
        },
      }),
    );
    page.emit("request", submit);
    page.emit("response", {
      request: () => submit,
      status: () => 200,
      headers: () => ({
        "content-type": "application/json; charset=utf-8",
        "content-encoding": "br",
      }),
      body: async () => body,
    });
    // NS-562: a reported success is a code for the page, never proof.
    expect(await finish()).toBe("ashby_success_reported");
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        msg: "Ashby post-click network",
        requests: 1,
        responses: 1,
        failures: 0,
        statuses: [200],
        submitRequests: 1,
        submitStatuses: [200],
        submitResults: ["success_reported"],
        operations: { application_submit: 1 },
      }),
    );
  } finally {
    log.mockRestore();
  }
});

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
  // The account view's members (NS-322 slice 3d-2b) are never used here: each one throws.
  const unused = async (): Promise<never> => {
    throw new Error("not used by these tests");
  };
  const accountLocator = (selector: string): DriverLocator & WorkdayLocator => ({
    ...page.locator(selector),
    nth: () => accountLocator(selector),
    inputValue: unused,
    check: unused,
    isChecked: unused,
    innerText: unused,
    evaluate: unused,
  });
  return {
    ...page,
    locator: accountLocator,
    evaluate: async <R, A>(_fn: (arg: A) => R, arg: A): Promise<R> => evaluate(arg) as Promise<R>,
  };
}

// How the fake browser answers `close()`: at once, never, or with an error.
type Answer = "ok" | "hang" | "fail";

function fakeGenericLauncher(log: string[], fail?: "launch" | "newPage", close: Answer = "ok") {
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
              return runnablePage();
            },
          };
        },
        close: () => {
          log.push("browser.close");
          if (close === "hang") return new Promise<void>(() => {});
          if (close === "fail") return Promise.reject(new TypeError("browser gone"));
          return Promise.resolve();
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
        },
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
      "browser.close",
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
      "browser.close",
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

  const BOUND = { candidateId: "c", applicationId: "a" };
  it.each([
    {
      name: "a send on Lever with the setting on",
      visibleCheck: true,
      verification: BOUND,
      host: "jobs.lever.co",
      visible: true,
    },
    {
      name: "a send on Ashby, whose form the guard's one POST doesn't cover",
      visibleCheck: true,
      verification: BOUND,
      host: "jobs.ashbyhq.com",
      visible: false,
    },
    {
      name: "the setting off",
      visibleCheck: false,
      verification: BOUND,
      host: "jobs.lever.co",
      visible: false,
    },
    { name: "the setting unset", verification: BOUND, host: "jobs.lever.co", visible: false },
    {
      name: "a page read, bound to no application",
      visibleCheck: true,
      host: "jobs.lever.co",
      visible: false,
    },
    {
      name: "a site with no check a person answers",
      visibleCheck: true,
      verification: BOUND,
      host: "jobs.example.com",
      visible: false,
    },
    {
      name: "a name every object has",
      visibleCheck: true,
      verification: BOUND,
      host: "constructor",
      visible: false,
    },
  ])(
    "opens a real window only for a send on a site with a live check: $name",
    ({ visible, name: _n, ...options }) => {
      expect(visibleFor(options)).toBe(visible);
    },
  );

  it.each([
    { host: "jobs.lever.co", headless: false },
    { host: "jobs.example.com", headless: true },
  ])(
    "starts the browser with headless $headless on $host, everything else the same (NS-597)",
    async ({ host, headless }) => {
      const log: string[] = [];
      const { launcher: plain, options } = fakeGenericLauncher(log);
      // The same fake, with a page that says which events were listened for.
      const listened: string[] = [];
      const launcher: GenericBrowserLauncher = {
        launch: async (o) => {
          const browser = await plain.launch(o);
          return {
            ...browser,
            newContext: async (c) => {
              const context = await browser.newContext(c);
              return {
                ...context,
                newPage: async () =>
                  Object.assign(await context.newPage(), {
                    on: (event: string) => void listened.push(event),
                  }),
              };
            },
          };
        },
      };
      const driver = await launchGenericDriver(
        { host, checks: CHECKS, visibleCheck: true, verification: BOUND },
        launcher,
      );
      await driver.close();
      const launched = options[0] as { proxy: { server: string } };
      expect(options.slice(0, 2)).toEqual([
        {
          headless,
          proxy: { server: launched.proxy.server, bypass: "<-loopback>" },
          args: ["--webrtc-ip-handling-policy=disable_non_proxied_udp"],
        },
        { acceptDownloads: false, serviceWorkers: "block" },
      ]);
      // Only a window keeps the machine's own file picker from showing.
      expect(listened).toEqual(headless ? [] : ["filechooser"]);
    },
  );

  it("never falls back to headless when the window can't open: one launch, and the proxy closed", async () => {
    const log: string[] = [];
    const { launcher, options } = fakeGenericLauncher(log, "launch");
    await expect(launchSession({ visible: true }, launcher, startProxyInto(log))).rejects.toThrow(
      "no browser",
    );
    expect([log.filter((l) => l === "launch").length, log.at(-1)]).toEqual([1, "proxy.close"]);
    expect((options[0] as { headless: boolean }).headless).toBe(false);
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
  // launch.ts takes its tracer when it loads, and OpenTelemetry's proxy tracer keeps the first
  // provider it delegates to: every test here shares this one exporter, reset after each.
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
      .map((s) => [s.attributes, s.status.code]);

  it("closes the proxy and records a browser left running when it won't close within the limit", async () => {
    traced();
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "hang");
    const session = await launchSession({}, launcher, startProxyInto(log));
    const closing = session.close();
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    await closing;
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "proxy.close"],
      [
        [
          {
            "northstar.browser_close.error": "BrowserCloseTimeout",
            "northstar.browser_close.outcome": "left_running",
          },
          SpanStatusCode.ERROR,
        ],
      ],
    ]);
  });

  it("records a browser that closes in time as closed, with no error", async () => {
    traced();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const session = await launchSession({}, launcher, startProxyInto(log));
    await session.close();
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "proxy.close"],
      [[{ "northstar.browser_close.outcome": "closed" }, SpanStatusCode.UNSET]],
    ]);
  });

  it("records a failed close by its error's class only", async () => {
    traced();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "fail");
    const session = await launchSession({}, launcher, startProxyInto(log));
    await session.close();
    expect(closeSpans()).toEqual([
      [
        {
          "northstar.browser_close.error": "TypeError",
          "northstar.browser_close.outcome": "left_running",
        },
        SpanStatusCode.ERROR,
      ],
    ]);
  });

  it("still closes the proxy within the limit when a failed start's browser won't close, and records it", async () => {
    traced();
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "newPage", "hang");
    const starting = launchSession({}, launcher, startProxyInto(log)).catch(
      (e: Error) => e.message,
    );
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    expect([await starting, log]).toEqual([
      "page crashed",
      ["proxy.start", "launch", "newContext", "newPage", "browser.close", "proxy.close"],
    ]);
    expect(closeSpans().map(([attributes]) => attributes)).toEqual([
      {
        "northstar.browser_close.error": "BrowserCloseTimeout",
        "northstar.browser_close.outcome": "left_running",
      },
    ]);
  });

  // NS-346 (#678, options 1 + 4): the browser stays until the worker restarts, and the caller is
  // told, so it shows under "Needs your attention" and not only on a span.
  it("tells the caller a browser was left running, by its error's class, only after the proxy closed", async () => {
    traced();
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "hang");
    const session = await launchSession(
      { onLeftRunning: (errorClass) => void log.push(`left_running:${errorClass}`) },
      launcher,
      startProxyInto(log),
    );
    const closing = session.close();
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    await closing;
    expect(log.slice(4)).toEqual([
      "browser.close",
      "proxy.close",
      "left_running:BrowserCloseTimeout",
    ]);
  });

  // The robustness pass's wording sweep (2026-12-10): the Greenhouse driver's browser follows the
  // same rule, with no proxy to close.
  it("records and tells the caller when the deterministic driver's browser won't close in time", async () => {
    traced();
    vi.useFakeTimers();
    const told: string[] = [];
    const launcher: BrowserLauncher = {
      launch: async () => ({
        newContext: async () => ({ newPage: async () => fakePage({ pages: {} }) }),
        close: () => new Promise<void>(() => {}),
      }),
    };
    const driver = await launchFormDriver(
      { hosts: greenhouse.hosts, onLeftRunning: (errorClass) => void told.push(errorClass) },
      launcher,
    );
    const closing = driver.close();
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    await closing;
    expect([told, closeSpans()]).toEqual([
      ["BrowserCloseTimeout"],
      [
        [
          {
            "northstar.browser_close.error": "BrowserCloseTimeout",
            "northstar.browser_close.outcome": "left_running",
          },
          SpanStatusCode.ERROR,
        ],
      ],
    ]);
  });

  it("tells the caller nothing when the browser closes in time", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log);
    const session = await launchSession(
      { onLeftRunning: () => void log.push("left_running") },
      launcher,
      startProxyInto(log),
    );
    await session.close();
    expect(log.slice(4)).toEqual(["browser.close", "proxy.close"]);
  });

  it("still closes the proxy when telling the caller fails, and records that failure's class on the span", async () => {
    traced();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "fail");
    const session = await launchSession(
      {
        onLeftRunning: () => {
          throw new RangeError("db down at db.example.com");
        },
      },
      launcher,
      startProxyInto(log),
    );
    await session.close();
    expect([log.slice(4), closeSpans()]).toEqual([
      ["browser.close", "proxy.close"],
      [
        [
          {
            "northstar.browser_close.error": "TypeError",
            "northstar.browser_close.report_error": "RangeError",
            "northstar.browser_close.outcome": "left_running",
          },
          SpanStatusCode.ERROR,
        ],
      ],
    ]);
  });

  it("still closes the proxy within the limit when telling the caller hangs", async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "hang");
    const session = await launchSession(
      { onLeftRunning: () => new Promise<void>(() => {}) },
      launcher,
      startProxyInto(log),
    );
    const closing = session.close();
    await vi.advanceTimersByTimeAsync(2 * BROWSER_CLOSE_MS);
    await closing;
    expect(log.slice(4)).toEqual(["browser.close", "proxy.close"]);
  });

  it("tells the caller about a failed start's browser left running too", async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, "newPage", "hang");
    const starting = launchSession(
      { onLeftRunning: (errorClass) => void log.push(`left_running:${errorClass}`) },
      launcher,
      startProxyInto(log),
    ).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(BROWSER_CLOSE_MS);
    expect([await starting, log.slice(4)]).toEqual([
      "page crashed",
      ["browser.close", "proxy.close", "left_running:BrowserCloseTimeout"],
    ]);
  });

  it("passes the caller's hook through launchGenericDriver", async () => {
    const log: string[] = [];
    const { launcher } = fakeGenericLauncher(log, undefined, "fail");
    const driver = await launchGenericDriver(
      {
        host: "jobs.example.com",
        checks: CHECKS,
        onLeftRunning: (errorClass) => void log.push(`left_running:${errorClass}`),
      },
      launcher,
    );
    await driver.close();
    // The driver's proxy is the real checking proxy here, so it doesn't write to the log.
    expect(log.slice(3)).toEqual(["browser.close", "left_running:TypeError"]);
  });
});

describe("networkSignalOf (NS-549, ADR-0088)", () => {
  it("says unknown when no submit request went out or none was answered", () => {
    expect([
      networkSignalOf({ requests: 0, statuses: [], failed: 0 }),
      networkSignalOf({ requests: 1, statuses: [], failed: 0 }),
    ]).toEqual(["unknown", "unknown"]);
  });

  it("says ok only when every submit answer was a 2xx and none failed", () => {
    expect([
      networkSignalOf({ requests: 1, statuses: [200], failed: 0 }),
      networkSignalOf({ requests: 2, statuses: [200, 204], failed: 0 }),
    ]).toEqual(["ok", "ok"]);
  });

  it("says failed on any other answer or a failed request", () => {
    expect([
      networkSignalOf({ requests: 1, statuses: [500], failed: 0 }),
      networkSignalOf({ requests: 2, statuses: [200, 422], failed: 0 }),
      networkSignalOf({ requests: 2, statuses: [200], failed: 1 }),
      networkSignalOf({ requests: 1, statuses: [], failed: 1 }),
    ]).toEqual(["failed", "failed", "failed", "failed"]);
  });
});
