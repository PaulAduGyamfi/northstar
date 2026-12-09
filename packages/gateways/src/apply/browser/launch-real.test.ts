import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import type { FormDriver } from "../driver.js";
import { DriverError } from "./driver.js";
import { type BrowserLauncher, launchFormDriver } from "./launch.js";

// The form driver in a real browser (NS-251, ADR-0028). Its other tests use a fake page, and
// NS-332's beta test covers filling and submitting in Chromium. This file checks what only a real
// browser can show: the driver keeps the page on the job site's own hosts. Every request goes
// through one `context.route` handler that answers synthetic pages for the job site and another
// host, and aborts anything else, so nothing reaches the network.

// The browser, found as the beta test finds it: NORTHSTAR_E2E_CHROMIUM, the pre-installed one in
// cloud sessions, else playwright-core's own build (what CI installs). In CI a missing browser
// fails these tests rather than skipping them.
const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
// A loopback port nothing listens on (the discard port).
const DEAD_PROXY = "http://127.0.0.1:9";
// Starting Chromium can take a few seconds on a loaded runner.
const TIMEOUT_MS = 60_000;

const SITE = "job-boards.greenhouse.io";
// Another host, which the route answers too, so a page that reached it would really load.
const ELSEWHERE = "careers.example.com";
const POSTING = `https://${SITE}/globex/jobs/4012345`;

// A plain application form: named fields and one submit button, as the reader expects.
const FORM = `<form method="post" action="/globex/jobs/4012345/apply">
  <label for="first_name">First name</label><input id="first_name" name="first_name" type="text">
  <label for="email">Email</label><input id="email" name="email" type="email">
  <button type="submit">Submit application</button>
</form>`;
const page = (body: string) =>
  `<!doctype html><html><head><title>Apply</title></head><body>${body}</body></html>`;

// What each synthetic URL answers: a page, or a redirect to another URL.
type Answer = { html: string } | { redirectTo: string };

// Every request the browser made, as "<resource type> <host><path>".
let requests: string[] = [];
const drivers: FormDriver[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.close();
  requests = [];
});

// Real Chromium with one route on each new context, answering only the given URLs.
function routed(answers: Record<string, Answer>): BrowserLauncher {
  return {
    async launch(options) {
      // Every request the route doesn't answer goes to a proxy address nothing listens on, so a
      // request Playwright doesn't hand to the route (a fulfilled redirect's next hop) fails here
      // instead of reaching the network.
      const browser = await chromium.launch({ ...options, proxy: { server: DEAD_PROXY } });
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            requests.push(`${request.resourceType()} ${url.host}${url.pathname}`);
            const answer = answers[`${url.origin}${url.pathname}`];
            if (answer === undefined) {
              await route.abort();
            } else if ("html" in answer) {
              await route.fulfill({ status: 200, contentType: "text/html", body: answer.html });
            } else {
              await route.fulfill({ status: 302, headers: { location: answer.redirectTo } });
            }
          });
          return context;
        },
        close: () => browser.close(),
      };
    },
  };
}

async function driverFor(answers: Record<string, Answer>): Promise<FormDriver> {
  if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
  const driver = await launchFormDriver(
    { hosts: greenhouse.hosts, executablePath: CHROMIUM, stepTimeoutMs: 15_000 },
    routed(answers),
  );
  drivers.push(driver);
  return driver;
}

describe("the form driver in a real browser (NS-251)", () => {
  it.runIf(RUNS)(
    "opens the job site's form when the page stays on the job site",
    async () => {
      const driver = await driverFor({ [POSTING]: { html: page(FORM) } });
      const state = await driver.open(POSTING);
      expect(state.kind).toBe("form");
      if (state.kind !== "form") return;
      expect(state.url).toBe(POSTING);
      expect(state.fields.map((f) => f.name)).toEqual(["first_name", "email"]);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "refuses an apply link on another host before the browser asks for anything",
    async () => {
      const elsewhere = `https://${ELSEWHERE}/apply`;
      const driver = await driverFor({ [elsewhere]: { html: page(FORM) } });
      await expect(driver.open(elsewhere)).rejects.toBeInstanceOf(DriverError);
      expect(requests).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "stops a page's own script from taking the browser to another host",
    async () => {
      const elsewhere = `https://${ELSEWHERE}/apply`;
      // The page sends itself elsewhere as it loads. The driver aborts that navigation before the
      // route sees it; Chromium then shows its own error page, which isn't the job site, so the
      // driver refuses rather than read anything.
      const leaving = `${FORM}<script>location.href = ${JSON.stringify(elsewhere)};</script>`;
      const driver = await driverFor({
        [POSTING]: { html: page(leaving) },
        [elsewhere]: { html: page(FORM) },
      });
      await expect(driver.open(POSTING)).rejects.toBeInstanceOf(DriverError);
      expect(requests).toContain(`document ${SITE}/globex/jobs/4012345`);
      expect(requests).not.toContain(`document ${ELSEWHERE}/apply`);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "never hands back a form after the job site's server redirects to another host",
    async () => {
      const elsewhere = `https://${ELSEWHERE}/apply`;
      const driver = await driverFor({
        [POSTING]: { redirectTo: elsewhere },
        [elsewhere]: { html: page(FORM) },
      });
      // Playwright doesn't hand a fulfilled redirect's next hop to the route, and the driver's own
      // guard doesn't see redirect hops either: the hop goes to the dead proxy and the load fails.
      // Whatever the failure, open must not answer a form.
      await expect(driver.open(POSTING)).rejects.toThrow();
      expect(requests).not.toContain(`document ${ELSEWHERE}/apply`);
    },
    TIMEOUT_MS,
  );
});
