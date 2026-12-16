import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { LaterPageValue, ValueKey } from "@northstar/domain";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KeyForQuestion } from "../browser/oracle-plan.js";
import {
  combo,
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
    "passes Paul's saved items as they are, touching none, and goes on (slice 4c)",
    async () => {
      const site = await open(walk([sectionTwo(), signatureSection()]));
      const outcome = await fillOracleSections(site, APPROVED, keyFor);
      // Next on the tiles section kept nothing typed: its tiles have no fields to hold.
      expect([outcome.kind, await read("__pages")]).toEqual(["ready_to_submit", [{}]]);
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

  it("does not press Oracle Submit when its final record fails", async () => {
    const site = await open(walk([signatureSection()]));
    const ready = await fillOracleSections(site, APPROVED, keyFor);
    if (ready.kind !== "ready_to_submit") throw Error("not ready");
    await expect(
      site.submit(ready.actions, async () => {
        throw Error("record refused");
      }),
    ).rejects.toThrow("record refused");
    expect(await read("__submitted")).not.toBe(true);
  }, 30000);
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

  // Slice 4c: Oracle's comboboxes and its phone box as the recording describes them. Typing
  // filters a list's rows, clicking a row sets the box to its words, and choosing the country adds
  // the State box, so the section must be read again.
  const ADDRESS_VALUES = {
    values: [
      ...VALUES,
      {
        key: { source: "address" as const, field: "country" as const },
        value: "United States",
        maxUses: 1,
      },
      {
        key: { source: "address" as const, field: "postalCode" as const },
        value: "10001",
        maxUses: 1,
      },
      { key: { source: "address" as const, field: "region" as const }, value: "NY", maxUses: 1 },
    ],
    signature: "Ada Example",
  };
  const comboScript = (laterBox: string) => `
    document.addEventListener("input", (e) => {
      const box = e.target;
      if (box.getAttribute("role") === "combobox") {
        const list = document.getElementById(box.getAttribute("aria-controls"));
        for (const row of list.querySelectorAll('[role="row"]')) {
          if (row.innerText.startsWith(box.value)) row.removeAttribute("hidden");
          else row.setAttribute("hidden", "");
        }
      }
      if (box.type === "tel") {
        const d = box.value.replace(/[^0-9]/g, "");
        box.value = "(" + d.slice(0, 3) + ") " + d.slice(3);
      }
    });
    document.addEventListener("click", (e) => {
      const row = e.target.closest && e.target.closest('[role="row"]');
      if (!row) return;
      const list = row.closest('[role="grid"]');
      const box = document.querySelector('[aria-controls="' + list.id + '"]');
      box.value = row.innerText.trim();
      if (box.name === "country" && !document.querySelector('[name="region2"]')) {
        box.closest(".apply-flow-block").insertAdjacentHTML("beforeend", ${JSON.stringify(laterBox)});
      }
    });`;
  // Rows that show only once the box's own toggle button is pressed; typing filters nothing.
  const toggleOnlyScript = () =>
    `
        document.addEventListener("click", (e) => {
          const t = e.target.closest && e.target.closest('button[id$="-toggle-button"]');
          if (t) {
            const box = document.getElementById(t.id.replace(/-toggle-button$/, ""));
            const list = document.getElementById(box.getAttribute("aria-controls"));
            for (const row of list.querySelectorAll('[role="row"]')) {
              if (row.innerText.startsWith(box.value)) row.removeAttribute("hidden");
            }
            return;
          }
          const row = e.target.closest && e.target.closest('[role="row"]');
          if (!row) return;
          const list = row.closest('[role="grid"]');
          document.querySelector('[aria-controls="' + list.id + '"]').value = row.innerText.trim();
        });
        const hideRows = () => {
          for (const row of document.querySelectorAll('[role="row"]')) row.setAttribute("hidden", "");
        };
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hideRows);
        else hideRows();`;
  const addressSection = () =>
    `<!doctype html><html><body><form class="apply-flow__content-form">` +
    `<div class="apply-flow-block apply-flow-block--personal-information-address-v2">` +
    combo("country", "Country", ["United States", "United States Minor Outlying Islands"]) +
    combo("postalCode", "ZIP Code", ["10001", "10002"]) +
    `</div>` +
    `<button type="button" class="apply-flow-pagination__button" data-qa="applyFlowPaginationNextButton">Next</button>` +
    `</form></body></html>`;

  it(
    "chooses each address box's one exact row, reads the section again when the country adds a box, and goes on",
    async () => {
      const state = combo("region2", "State", ["NY", "NJ"]);
      const site = await open(walk([addressSection(), signatureSection()], comboScript(state)));
      const outcome = await fillOracleSections(site, ADDRESS_VALUES, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual([
        "ready_to_submit",
        [{ country: "United States", postalCode: "10001", region2: "NY" }],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "holds a phone the site reformats, by its digits",
    async () => {
      const site = await open(walk([contactSection(), signatureSection()], comboScript("")));
      const outcome = await fillOracleSections(site, APPROVED, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual([
        "ready_to_submit",
        [{ firstName: "Ada", lastName: "Example", tel: "(555) 0100" }],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "never takes typed text for a pick: a click the site ignores stops before Next",
    async () => {
      // The site filters its list but its rows do nothing when clicked.
      const ignores = comboScript("").replace('document.addEventListener("click"', 'void ("click"');
      const site = await open(walk([addressSection(), signatureSection()], ignores));
      const outcome = await fillOracleSections(site, ADDRESS_VALUES, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual(["unknown", []]);
    },
    TIMEOUT_MS,
  );

  it(
    "chooses nothing when the value names no row exactly, and stops pressing nothing",
    async () => {
      const values = ADDRESS_VALUES.values.map((v) =>
        v.key.source === "address" && v.key.field === "postalCode" ? { ...v, value: "1000" } : v,
      );
      const site = await open(walk([addressSection(), signatureSection()], comboScript("")));
      const outcome = await fillOracleSections(site, { ...ADDRESS_VALUES, values }, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual(["unknown", []]);
    },
    TIMEOUT_MS,
  );
  // What a real run may meet that the first stub didn't (the "first real run" pass, 2026-12-10).
  it(
    "types the whole ZIP code when its list answers only a whole code, and still picks the one row",
    async () => {
      // The ZIP list shows a row only for the code typed in full, as the recording's lookup did.
      const whole = comboScript("").replace(
        "row.innerText.startsWith(box.value)",
        '(box.name === "postalCode" ? row.innerText === box.value : row.innerText.startsWith(box.value))',
      );
      const site = await open(walk([addressSection(), signatureSection()], whole));
      const outcome = await fillOracleSections(site, ADDRESS_VALUES, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual([
        "ready_to_submit",
        [{ country: "United States", postalCode: "10001" }],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "opens a list that typing doesn't open with the box's own toggle button",
    async () => {
      // Typing filters nothing here: the rows show only once the toggle button is pressed.
      const toggleOnly = toggleOnlyScript();
      const site = await open(walk([addressSection(), signatureSection()], toggleOnly));
      const outcome = await fillOracleSections(site, ADDRESS_VALUES, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual([
        "ready_to_submit",
        [{ country: "United States", postalCode: "10001" }],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "answers the employer's questions while a cookie banner covers the whole page",
    async () => {
      // A banner over everything takes every pointer press; the answers are pressed in the page.
      const banner = `document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.insertAdjacentHTML("beforeend",
          '<div role="dialog" aria-label="Cookie Consent Message" class="orc-cookie-banner" style="position:fixed;inset:0;z-index:99;background:#fff"></div>');
      });`;
      const site = await open(walk([sectionThree(), signatureSection()], banner));
      const outcome = await fillOracleSections(site, APPROVED, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual([
        "ready_to_submit",
        [{ "300000111-1": "Y", "300000222-2": "N" }],
      ]);
    },
    TIMEOUT_MS,
  );
  it(
    "never presses a toggle the page hides, so a list only it would open stays shut",
    async () => {
      // The same page as the toggle case, but its toggle buttons are hidden: a press nobody could
      // make by hand is never made, and the pick stops.
      const html = walk([addressSection(), signatureSection()], toggleOnlyScript()).replaceAll(
        'type="button" id="',
        'type="button" hidden id="',
      );
      const site = await open(html);
      const outcome = await fillOracleSections(site, ADDRESS_VALUES, keyFor);
      expect([outcome.kind, await read("__pages")]).toEqual(["unknown", []]);
    },
    TIMEOUT_MS,
  );

  it(
    "never presses a Yes/No label whose radio's id another element in the page also has",
    async () => {
      // A second element with the first question's radio id, outside the form: the label's press
      // would reach whichever comes first, so the question isn't answered and nothing goes on.
      const twin = `document.addEventListener("DOMContentLoaded", () => {
        const id = document.querySelector('input[type="radio"]').id;
        document.body.insertAdjacentHTML("afterbegin", '<input type="checkbox" id="' + id + '">');
      });`;
      const site = await open(walk([sectionThree(), signatureSection()], twin));
      const outcome = await fillOracleSections(site, APPROVED, keyFor);
      expect([
        outcome.kind,
        await read("__pages"),
        await tab.isChecked('body > input[type="checkbox"]'),
      ]).toEqual(["unknown", [], false]);
    },
    TIMEOUT_MS,
  );
});
