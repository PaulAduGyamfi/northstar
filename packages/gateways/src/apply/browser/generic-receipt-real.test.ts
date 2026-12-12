import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { type Browser, chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isGenericConfirmation } from "../generic-confirmation.js";
import type { DriverPage } from "./driver.js";
import { createGenericDriver, type GuardContext } from "./generic-browser.js";

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const HOST = "careers.example.com";
const APPLY = `https://${HOST}/jobs/42/apply`;
const HTML = `<!doctype html><html><body>
<form id="application" method="post">
  <label for="first">First name</label><input id="first" name="first" required>
  <button type="submit">Submit application</button>
</form>
<script>
document.getElementById('application').addEventListener('submit', (event) => {
  event.preventDefault();
  history.pushState({}, '', '/jobs/42/thanks');
  document.body.innerHTML = '<h1>Thank you for applying. We received your application.</h1>';
});
</script></body></html>`;

let browser: Browser;
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the generic receipt test");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
}, 60_000);
afterAll(async () => browser?.close());

describe.runIf(RUNS)("generic receipt on a real Chromium page", () => {
  it("captures the before and after evidence and recognizes one submit", async () => {
    const context = await browser.newContext();
    try {
      await context.route("**/*", (route) =>
        route.request().url() === APPLY
          ? route.fulfill({ status: 200, contentType: "text/html", body: HTML })
          : route.abort(),
      );
      const page = await context.newPage();
      const driver = createGenericDriver({
        page: page as unknown as DriverPage,
        context: context as unknown as GuardContext,
        host: HOST,
        checks: {
          isPublicAddress: () => true,
          resolvesPublic: async () => true,
          prohibited: () => false,
        },
        stepTimeoutMs: 15_000,
        onClose: async () => {},
      });
      const opened = await driver.open(APPLY);
      expect(opened.kind).toBe("form");
      const after = await driver.fillAndSubmit(
        [{ locator: "first", kind: "text", value: "Ada", optionIndex: null }],
        [],
      );
      expect(after.kind === "page" && after.shown?.wordsBefore).toContain("Submit application");
      expect(after.kind === "page" && after.shown?.formGone).toBe(true);
      expect(isGenericConfirmation(APPLY, after)).toBe(true);
    } finally {
      await context.close();
    }
  }, 30_000);
});
