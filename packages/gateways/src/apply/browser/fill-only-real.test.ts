import { existsSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { CandidateId } from "@northstar/domain";
import { chromium } from "playwright-core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import type { FormDriver } from "../driver.js";
import { fillOnlyApplication } from "../fill-only.js";
import { mapPackage } from "../map.js";
import { APPLY_URLS, makePackage, RESUME, sha } from "../test/fixtures.js";
import { type BrowserLauncher, launchFormDriver } from "./launch.js";

// Fill-only in a real browser (NS-459): every field of a Greenhouse-shaped form is filled, the
// filled page's screenshot is taken, and the form is never sent. The page is synthetic, answered by
// one `context.route` handler that also logs every request it sees; anything it doesn't answer is
// aborted, and the browser's proxy is a closed loopback port, so nothing reaches the network.
// A positive control sends the same form through an ordinary press, so the test can tell "never
// sent" from "a press that didn't reach the route".

// The browser, found as launch-real.test.ts finds it, then the newest full Chromium already in
// Playwright's cache (a machine whose playwright-core expects a newer build than it installed).
const cached = (): string[] => {
  const root = join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    .map((d) => join(root, d, "chrome-linux64", "chrome"));
};
const CHROMIUM =
  [
    process.env.NORTHSTAR_E2E_CHROMIUM,
    "/opt/pw-browsers/chromium",
    chromium.executablePath(),
    ...cached(),
  ].find((path): path is string => path !== undefined && path !== "" && existsSync(path)) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 60_000;

const candidateId = CandidateId.parse("33333333-3333-4333-8333-333333333333");
const POSTING = APPLY_URLS.greenhouse;
const ACTION = "/examplecorp/jobs/4001/apply";

// A Greenhouse-shaped form with every field the package fills, one submit button, and a script that
// asks for `/seen/<name>` once a field holds a value, so the route's log shows what was filled.
const FORM = `<form method="post" action="${ACTION}" enctype="multipart/form-data">
  <label for="first_name">First name</label><input id="first_name" name="first_name" type="text" required>
  <label for="last_name">Last name</label><input id="last_name" name="last_name" type="text" required>
  <label for="email">Email</label><input id="email" name="email" type="email" required>
  <label for="resume">Resume</label><input id="resume" name="resume" type="file" required>
  <label for="question_1001">Are you authorized to work here?</label>
  <select id="question_1001" name="question_1001" required>
    <option value="">Select</option><option value="Yes">Yes</option><option value="No">No</option>
  </select>
  <label for="question_1002">Anything else?</label><textarea id="question_1002" name="question_1002"></textarea>
  <input type="hidden" name="authenticity_token" value="synthetic">
  <button type="submit">Submit application</button>
</form>
<script>
  for (const el of document.querySelectorAll("form [name]")) {
    const seen = () => {
      if (el.type === "file" ? el.files.length > 0 : el.value !== "") fetch("/seen/" + el.name);
    };
    el.addEventListener("input", seen);
    el.addEventListener("change", seen);
  }
</script>`;
const page = (body: string) =>
  `<!doctype html><html><head><title>Apply</title></head><body>${body}</body></html>`;

// Every request the route saw, as "<method> <path>".
let requests: string[] = [];
const drivers: FormDriver[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.close();
  requests = [];
});

let deadProxy = "";
beforeAll(async () => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
  deadProxy = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
});

// Real Chromium, the posting answered with the form and its action with a confirmation page.
const routed: BrowserLauncher = {
  async launch(options) {
    const browser = await chromium.launch({ ...options, proxy: { server: deadProxy } });
    return {
      async newContext(contextOptions) {
        const context = await browser.newContext(contextOptions);
        await context.route("**/*", async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          requests.push(`${request.method()} ${url.pathname}`);
          if (`${url.origin}${url.pathname}` === POSTING) {
            await route.fulfill({ status: 200, contentType: "text/html", body: page(FORM) });
          } else if (url.pathname === ACTION) {
            await route.fulfill({
              status: 200,
              contentType: "text/html",
              body: page("<h1>Thank you for applying.</h1>"),
            });
          } else {
            await route.abort();
          }
        });
        return context;
      },
      close: () => browser.close(),
    };
  },
};

async function driver(): Promise<FormDriver> {
  if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
  const opened = await launchFormDriver(
    { hosts: greenhouse.hosts, executablePath: CHROMIUM, stepTimeoutMs: 15_000 },
    routed,
  );
  drivers.push(opened);
  return opened;
}

const pkg = makePackage("greenhouse");
const files = new Map([[sha(RESUME), RESUME]]);

describe("fill-only in a real browser (NS-459)", () => {
  it.runIf(RUNS)(
    "fills every field and takes the filled page's picture, and the form is never sent",
    async () => {
      const opened = await driver();
      const result = await fillOnlyApplication(
        { readFile: async (s) => files.get(s) ?? null, openDriver: () => opened },
        { candidateId, package: pkg },
      );
      expect(result.ok && result.value.outcome).toBe("filled");
      const shot = result.ok && result.value.outcome === "filled" && result.value.filled;
      // A PNG of the filled page.
      expect(shot && [...(shot.screenshotPng ?? []).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      // The posting was loaded, and its action never asked for, by any method.
      expect(requests).toContain(`GET /examplecorp/jobs/4001`);
      expect(requests.filter((r) => r.endsWith(ACTION))).toEqual([]);
      const seen = new Set(requests.filter((r) => r.startsWith("GET /seen/")));
      expect([...seen].sort()).toEqual(
        ["email", "first_name", "last_name", "question_1001", "question_1002", "resume"].map(
          (n) => `GET /seen/${n}`,
        ),
      );
    },
    TIMEOUT_MS,
  );

  it.runIf(RUNS)(
    "sends the same form through an ordinary press, so the route would see a send",
    async () => {
      const opened = await driver();
      const state = await opened.open(POSTING);
      expect(state.kind).toBe("form");
      if (state.kind !== "form") return;
      const plan = mapPackage(greenhouse, state.fields, pkg);
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      await opened.fillAndSubmit(
        plan.value.fills,
        plan.value.files.map((f) => ({ field: f.field, fileName: "resume.pdf", bytes: RESUME })),
        async () => {},
      );
      expect(requests).toContain(`POST ${ACTION}`);
    },
    TIMEOUT_MS,
  );
});
