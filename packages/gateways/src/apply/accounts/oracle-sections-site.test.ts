import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { LaterPageValue, ValueKey } from "@northstar/domain";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KeyForQuestion } from "../browser/oracle-plan.js";
import {
  contactSection,
  emptyTilesSection,
  sectionThree,
  sectionTwo,
  signatureSection,
} from "../browser/test/oracle-page.js";
import { fillOracleSections } from "./oracle-sections.js";
import { createOracleSite, type OraclePage } from "./oracle-site.js";

// Oracle's sections after the sign-in (NS-391 slice 3c), filled in real Chromium on a synthetic
// walk built from the recording: contact boxes, saved tiles, the employer's Yes/No questions,
// then the e-signature with Submit. Pages are served for a made-up tenant host through the
// context's route; every other request is aborted and the proxy is a closed port.

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 90_000;
const HOST = "acme.fa.us2.oraclecloud.com";
const URL_ = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001/apply/section/1`;

const AUTH: ValueKey = { source: "setting", field: "work_authorization", qualifier: null };
const SPONSOR: ValueKey = { source: "setting", field: "needs_sponsorship", qualifier: null };
const VALUES: LaterPageValue[] = [
  { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
  { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
  { key: { source: "contact", field: "phone" }, value: "555 0100", maxUses: 1 },
  { key: AUTH, value: "Yes", maxUses: 1 },
  { key: SPONSOR, value: "No", maxUses: 1 },
];
const APPROVED = { values: VALUES, signature: "Ada Example" };
const keyFor: KeyForQuestion = (label) =>
  label.startsWith("Are you legally authorized")
    ? AUTH
    : label.startsWith("Will you")
      ? SPONSOR
      : null;

const bodyOf = (html: string): string =>
  html.slice(html.indexOf("<body>") + "<body>".length, html.lastIndexOf("</body>"));

// The walk's own script, as Oracle's app would behave: Next keeps what the section holds on
// `window.__pages` and swaps in the next section; Submit marks `window.__submitted`.
function walk(pages: string[], script = ""): string {
  const bodies = JSON.stringify(pages.map(bodyOf));
  const js = `
    const BODIES = ${bodies};
    let at = 0;
    window.__pages = [];
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (t.closest('[data-qa="applyFlowPaginationNextButton"]')) {
        const held = {};
        for (const i of document.querySelectorAll("form input")) {
          if (i.type === "radio") { if (i.checked) held[i.name] = i.value; }
          else held[i.name || i.type] = i.value;
        }
        window.__pages.push(held);
        if (!window.__stay) { at++; document.body.innerHTML = BODIES[at]; }
      } else if (t.closest(".apply-flow-pagination__submit-button")) {
        window.__submitted = true;
      }
    });
    ${script}`;
  return pages[0]?.replace("<body>", `<head><script>${js}</script></head><body>`) ?? "";
}

let browser: Browser;
let context: BrowserContext;
let tab: Page;
let served = "";
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the Oracle sections: install it first");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
  context = await browser.newContext();
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).host === HOST) {
      await route.fulfill({ status: 200, contentType: "text/html", body: served });
    } else await route.abort();
  });
}, TIMEOUT_MS);
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  if (!RUNS) return;
  await tab?.close();
  tab = await context.newPage();
});

async function open(html: string) {
  served = html;
  await tab.goto(URL_);
  return createOracleSite({ page: tab as unknown as OraclePage, host: HOST });
}
const read = (what: string) => tab.evaluate(`window.${what} ?? null`);

describe.runIf(RUNS)("fillOracleSections on a walk built like the recording", () => {
  it(
    "fills every section from the approved values and stops at Submit without pressing it",
    async () => {
      const site = await open(
        walk([contactSection(), emptyTilesSection(), sectionThree(), signatureSection()]),
      );
      expect(await fillOracleSections(site, APPROVED, keyFor)).toEqual({
        kind: "ready_to_submit",
        sections: 4,
        actions: [{ kind: "type", locator: "fullName", value: "Ada Example" }],
      });
      expect([
        await read("__pages"),
        await tab.inputValue('input[name="fullName"]'),
        await read("__submitted"),
      ]).toEqual([
        [
          { firstName: "Ada", lastName: "Example", tel: "555 0100" },
          {},
          { "300000111-1": "Y", "300000222-2": "N" },
        ],
        "Ada Example",
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "stops on a required question nothing approved answers, pressing nothing on that section",
    async () => {
      const site = await open(walk([sectionThree(), signatureSection()]));
      const only = (label: string) => (label.startsWith("Are you legally") ? AUTH : null);
      expect([await fillOracleSections(site, APPROVED, only), await read("__pages")]).toEqual([
        { kind: "unmapped_required", missing: ["300000222-2"] },
        [],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "stops on saved items the site kept from an earlier application, pressing nothing",
    async () => {
      const site = await open(walk([sectionTwo(), signatureSection()]));
      expect([await fillOracleSections(site, APPROVED, keyFor), await read("__pages")]).toEqual([
        { kind: "unapproved_on_site", prefilled: [], savedItems: 1 },
        [],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "stops on an optional box the site already answered",
    async () => {
      const kept = contactSection().replace(
        `<input type="tel"`,
        `<label for="middleNames-39">Middle Name</label><input id="middleNames-39" name="middleNames" type="text" value="Q"><input type="tel"`,
      );
      const site = await open(walk([kept, signatureSection()]));
      expect([await fillOracleSections(site, APPROVED, keyFor), await read("__pages")]).toEqual([
        { kind: "unapproved_on_site", prefilled: ["middleNames"], savedItems: 0 },
        [],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses Submit once on the last section, and nothing when a value changed since the fill",
    async () => {
      const site = await open(walk([signatureSection()]));
      const ready = await fillOracleSections(site, APPROVED, keyFor);
      if (ready.kind !== "ready_to_submit") throw new Error("not ready");
      expect([await site.submit(ready.actions), await read("__submitted")]).toEqual([
        { ok: true, value: "stayed" },
        true,
      ]);
      const again = await open(walk([signatureSection()]));
      const readyAgain = await fillOracleSections(again, APPROVED, keyFor);
      if (readyAgain.kind !== "ready_to_submit") throw new Error("not ready");
      await tab.fill('input[name="fullName"]', "Someone Else");
      expect([await again.submit(readyAgain.actions), await read("__submitted")]).toEqual([
        { ok: false, unknown: true },
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "reads a challenge shown after Submit as a press that left the page, never as nothing pressed",
    async () => {
      const captcha = `document.addEventListener("click", (e) => {
        if (e.target.closest(".apply-flow-pagination__submit-button"))
          document.body.innerHTML = '<div class="h-captcha"></div>';
      });`;
      const site = await open(walk([signatureSection()], captcha));
      const ready = await fillOracleSections(site, APPROVED, keyFor);
      if (ready.kind !== "ready_to_submit") throw new Error("not ready");
      expect([await site.submit(ready.actions), await read("__submitted")]).toEqual([
        { ok: true, value: "left" },
        true,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses no Next when the page clears a typed value",
    async () => {
      const clears = `document.addEventListener("input", (e) => {
        if (e.target.name === "lastName") document.querySelector("[name=firstName]").value = "";
      });`;
      const site = await open(walk([contactSection(), signatureSection()], clears));
      expect([await fillOracleSections(site, APPROVED, keyFor), await read("__pages")]).toEqual([
        { kind: "unknown" },
        [],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "reads a Next that leaves the same section showing as unknown",
    async () => {
      const site = await open(
        walk([contactSection(), signatureSection()], "window.__stay = true;"),
      );
      expect(await fillOracleSections(site, APPROVED, keyFor)).toEqual({ kind: "unknown" });
    },
    TIMEOUT_MS,
  );
});
