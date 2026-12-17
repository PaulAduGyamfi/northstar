import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import type { FormDriver } from "../driver.js";
import { DriverError, readShownWords, shownWords } from "./driver.js";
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

// The requests the route answered or aborted, as "<resource type> <host><path>".
let requests: string[] = [];
// Every request the browser started, seen or not by the route (a request listener on the
// context): a navigation the driver aborted, or a redirect's next hop, shows here too.
let started: string[] = [];
const drivers: FormDriver[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.close();
  requests = [];
  started = [];
});

// A loopback port the test bound and closed, so nothing listens there: the browser's proxy. Any
// request that is neither routed nor to loopback fails there instead of reaching the network.
let deadProxy = "";
// A plain-HTTP server on loopback serving the form, standing in for "another site" that a
// server redirect can really reach. The browser goes to 127.0.0.1 past its proxy, and the route never
// sees a fulfilled redirect's next hop, so this is the one way to load an off-site page here.
let elsewhereServer: Server;
let elsewhereOrigin = "";

const listening = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)),
  );
const closed = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

beforeAll(async () => {
  const probe = createServer();
  deadProxy = `http://127.0.0.1:${await listening(probe)}`;
  await closed(probe);
  elsewhereServer = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" }).end(page(FORM));
  });
  elsewhereOrigin = `http://127.0.0.1:${await listening(elsewhereServer)}`;
});
afterAll(async () => {
  await closed(elsewhereServer);
});

// Real Chromium with one route on each new context, answering only the given URLs.
function routed(answers: Record<string, Answer>): BrowserLauncher {
  return {
    async launch(options) {
      // Every request the route doesn't answer goes to the dead proxy, but 127.0.0.1, where only
      // the test's own server listens.
      const browser = await chromium.launch({
        ...options,
        proxy: { server: deadProxy, bypass: "127.0.0.1" },
      });
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          context.on("request", (request) => {
            const url = new URL(request.url());
            started.push(`${request.resourceType()} ${url.host}${url.pathname}`);
          });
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
      // Not even a request the driver's own guard would abort: `open` refused before `goto`.
      expect(started).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "stops a page's own script from taking the browser to another host",
    async () => {
      const elsewhere = `https://${ELSEWHERE}/apply`;
      // The page sends itself elsewhere as it loads. The browser starts that navigation, and the
      // driver's guard aborts it before the route sees it. Chromium then shows its own error page,
      // which isn't the job site, so `open` refuses; the request lines are what show the guard
      // worked (without it the route would serve the other host's page).
      const leaving = `${FORM}<script>location.href = ${JSON.stringify(elsewhere)};</script>`;
      const driver = await driverFor({
        [POSTING]: { html: page(leaving) },
        [elsewhere]: { html: page(FORM) },
      });
      await expect(driver.open(POSTING)).rejects.toBeInstanceOf(DriverError);
      expect(started).toContain(`document ${ELSEWHERE}/apply`);
      expect(requests).toContain(`document ${SITE}/globex/jobs/4012345`);
      expect(requests).not.toContain(`document ${ELSEWHERE}/apply`);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "refuses the page a job site's server redirect lands on when it is another site",
    async () => {
      const elsewhere = `${elsewhereOrigin}/apply`;
      const driver = await driverFor({ [POSTING]: { redirectTo: elsewhere } });
      // The driver's guard never sees a redirect's next hop, so the browser really loads the
      // other site's form; the driver's check of where the page ended up is what refuses it.
      await expect(driver.open(POSTING)).rejects.toThrow("the page left the adapter's hosts");
      expect(started).toContain(`document ${new URL(elsewhere).host}/apply`);
    },
    TIMEOUT_MS,
  );
});

// What the confirmation markers read since NS-395: the words the browser shows (`innerText`),
// never the saved HTML. Each page below hides "thank you for applying" in a way NS-387's HTML
// scanner had to guess at, or couldn't see at all (a script writing raw text into the DOM).
const THANKS = "thank you for applying";
const HIDDEN_THANKS: ReadonlyArray<readonly [string, string]> = [
  ["a script's string", `<p>Shown</p><script>window.msg = "Thank you for applying";</script>`],
  ["a script never closed", "<p>Shown</p><script>Thank you for applying"],
  [
    "a script after a letter that grows when lower-cased",
    "İ<script>x</script><script>Thank you for applying</script>",
  ],
  ["a closer that only starts with the name", "<script></script-x>Thank you for applying</script>"],
  ["a style with a near-miss closer", "<style></styles>Thank you for applying</style>"],
  ["a nested template", "<template><template>x</template>Thank you for applying</template>"],
  ["a comment with a > inside", "<p>Shown</p><!-- a > Thank you for applying -->"],
  [
    "a script holding a comment opener",
    "<script><!--<script></script>thank you for applying</script>-->",
  ],
  ["a closer after a vertical tab", "<script></script\u000b>thank you for applying</script>"],
  [
    "a template holding a script",
    "<template><script></template></script>thank you for applying</template>",
  ],
  ["a template holding a comment", "<template><!--</template>-->thank you for applying</template>"],
  [
    "a title, an iframe's fallback and a text box",
    "<title>Thank you for applying</title><iframe>thank you for applying</iframe><textarea>thank you for applying</textarea><p>Shown</p>",
  ],
  ["a noscript element", "<noscript>Thank you for applying</noscript><p>Shown</p>"],
  [
    "text CSS doesn't render",
    `<p>Shown</p><p hidden>Thank you for applying</p><div style="display:none">Thank you for applying</div>`,
  ],
  [
    "a comment a script writes with -->",
    `<p>Shown</p><script>document.body.append(document.createComment("--> Thank you for applying"))</script>`,
  ],
  [
    "a style whose text a script sets with </style>",
    `<p>Shown</p><script>const s = document.createElement("style"); s.textContent = "</style>Thank you for applying"; document.body.append(s)</script>`,
  ],
  [
    "a template attribute holding </template>",
    `<template><p title="</template>">Thank you for applying</p></template><p>Shown</p>`,
  ],
  [
    "100,000 unclosed script openers",
    `<p>Shown</p>${"<script>".repeat(100_000)}Thank you for applying`,
  ],
];

// The same form, posting straight to the confirmation path: the route never sees a redirect's
// next hop, so the page the post answers is the confirmation page itself.
const DONE = `https://${SITE}/globex/jobs/4012345/confirmation`;
const FORM_TO_DONE = FORM.replace(
  'action="/globex/jobs/4012345/apply"',
  `action="${new URL(DONE).pathname}"`,
);
const FILLS = [
  { field: "first_name", value: "Ada" },
  { field: "email", value: "ada@example.com" },
];

describe("the words the driver reads as shown (NS-395)", () => {
  it.runIf(RUNS).each(HIDDEN_THANKS)(
    "leaves out thanks hidden in %s",
    async (_name, body) => {
      if (CHROMIUM === null) throw new Error("no Chromium: install it first");
      // The dead proxy, so the browser's own requests never take HTTPS_PROXY from the
      // environment, as every other real-browser test here does.
      const browser = await chromium.launch({
        executablePath: CHROMIUM,
        proxy: { server: deadProxy },
      });
      try {
        const tab = await browser.newPage();
        await tab.setContent(page(body));
        const shown = shownWords(await tab.evaluate(readShownWords, null));
        // The thanks is left out, and the page's visible words, where it has some, are still read.
        expect([shown.toLowerCase().includes(THANKS), shown.includes("Shown")]).toEqual([
          false,
          body.includes("<p>Shown</p>"),
        ]);
      } finally {
        await browser.close();
      }
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "takes the job site's confirmation page with its visible thanks as a confirmation",
    async () => {
      const driver = await driverFor({
        [POSTING]: { html: page(FORM_TO_DONE) },
        [DONE]: { html: page("<h1>Thank you for applying.</h1>") },
      });
      expect((await driver.open(POSTING)).kind).toBe("form");
      const after = await driver.fillAndSubmit(FILLS, []);
      expect(after.kind === "page" && greenhouse.isConfirmation(after)).toBe(true);
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "doesn't take the confirmation page as one when its thanks is only in a script",
    async () => {
      const driver = await driverFor({
        [POSTING]: { html: page(FORM_TO_DONE) },
        [DONE]: { html: page(`<p>Done</p><script>window.m = "Thank you for applying"</script>`) },
      });
      await driver.open(POSTING);
      const after = await driver.fillAndSubmit(FILLS, []);
      expect(after.kind === "page" && greenhouse.isConfirmation(after)).toBe(false);
    },
    TIMEOUT_MS,
  );
});
