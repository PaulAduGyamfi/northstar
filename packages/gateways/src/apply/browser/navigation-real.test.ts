import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Route } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriverPage } from "./driver.js";
import { openPosting } from "./navigation.js";

// Opening a posting in a real Chromium (NS-460). A careers page whose document is ready but one of
// whose resources never finishes (a tracker, hCaptcha's frames) must still open: the readers poll
// for the form, and waiting for the page's `load` read a working site as timing out. Every request
// goes through `context.route`, which answers the posting and holds the image open, and the
// browser's proxy is a closed loopback port, so nothing reaches the network.

// The browser, found as the other real-browser tests find it. In CI a missing one fails.
const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 60_000;

const POSTING = "https://careers.example.com/jobs/42";
const PAGE = `<!doctype html><html><head><title>Apply</title></head><body>
  <img src="https://cdn.example.com/never.png" alt="">
  <form method="post" action="/jobs/42/apply">
    <label for="email">Email</label><input id="email" name="email" type="email">
    <button type="submit">Submit application</button>
  </form></body></html>`;

let browser: Browser | null = null;
let deadProxy = "";
const held: Route[] = [];

beforeAll(async () => {
  if (!RUNS) return;
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
  deadProxy = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    ...(CHROMIUM === null ? {} : { executablePath: CHROMIUM }),
    proxy: { server: deadProxy },
  });
}, TIMEOUT_MS);

afterAll(async () => {
  for (const route of held.splice(0)) await route.abort().catch(() => {});
  await browser?.close();
});

describe.runIf(RUNS)("opening a posting in a real browser (NS-460)", () => {
  it(
    "opens a page whose image never finishes and finds its form, within the posting's budget",
    async () => {
      if (browser === null) throw new Error("no Chromium for a real-browser test");
      const context = await browser.newContext();
      await context.route("**/*", async (route) => {
        const url = route.request().url();
        if (url === POSTING) {
          await route.fulfill({ status: 200, contentType: "text/html", body: PAGE });
          return;
        }
        // The image: never answered while the test runs, like a request that never ends.
        held.push(route);
      });
      const page = await context.newPage();
      const started = Date.now();
      // Before NS-460 this waited for `load`, which the held image never lets fire: both
      // attempts timed out and the read failed.
      await openPosting(page as unknown as DriverPage, POSTING, 3_000, () => {});
      const elapsed = Date.now() - started;
      const fields = await page.locator("form input[name=email]").count();
      await context.close();
      // The settle may use the posting's whole budget; it never throws or reloads past it.
      expect([fields, elapsed < 3_000 + 2_000]).toEqual([1, true]);
    },
    TIMEOUT_MS,
  );
});
