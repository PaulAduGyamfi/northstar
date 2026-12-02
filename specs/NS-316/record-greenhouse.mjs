// NS-316: records the STRUCTURE of one public Greenhouse application page, so the driver's
// stand-in rule can be checked against the real board (spec, slice 2). Run only with Paul's OK
// (network beyond the package registry):
//
//   cd packages/gateways && node ../../specs/NS-316/record-greenhouse.mjs \
//     https://job-boards.greenhouse.io/<board>/jobs/<id> [chromium path]
//
// What it does:
// - It opens the page in headless Chromium (playwright-core, the installed browser) and lets only
//   GET requests to ALLOWED hosts through. Every other request (other hosts, any POST) is aborted
//   and its host is printed, so the list of hosts the page needs is visible.
// - It reads each form control's structure: tag, type, name, id, role, required, aria-required,
//   tabindex, aria-hidden, aria-controls and class tokens only.
// - It opens the first combobox with ArrowDown and reads its list's structure: the list's role,
//   the options' roles and tags, and the classes above the combobox, up to its control box. It
//   types nothing, chooses nothing, uploads nothing and presses no button, so nothing is sent.
// - It prints JSON. Text (labels, option text, posting content) is never printed: ids and class
//   tokens are kept, and the company's question ids are replaced before anything is committed.
import { createRequire } from "node:module";

// playwright-core from the package it belongs to (run from packages/gateways).
const { chromium } = createRequire(`${process.cwd()}/package.json`)("playwright-core");

const ALLOWED = new Set(["job-boards.greenhouse.io", "boards.greenhouse.io"]);
const url = process.argv[2];
if (!url || !ALLOWED.has(new URL(url).hostname) || new URL(url).protocol !== "https:") {
  console.error("Give one https job-boards.greenhouse.io posting URL.");
  process.exit(1);
}
const browser = await chromium.launch({
  // The installed Chromium: the third argument, else the sandbox's pre-installed build.
  executablePath: process.argv[3] ?? "/opt/pw-browsers/chromium-1243/chrome-linux/chrome",
});
const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
const refused = new Set();
await page.route("**/*", async (route) => {
  const req = route.request();
  const host = new URL(req.url()).hostname;
  if (req.method() === "GET" && ALLOWED.has(host)) return route.continue();
  refused.add(`${req.method()} ${host}`);
  return route.abort();
});
await page.goto(url, { waitUntil: "load", timeout: 30_000 });
const controls = await page.evaluate(() =>
  [...document.querySelectorAll("form input, form select, form textarea, form button")].map((e) => {
    const a = (n) => e.getAttribute(n);
    return {
      tag: e.tagName.toLowerCase(),
      type: a("type"),
      name: a("name"),
      id: a("id"),
      role: a("role"),
      required: e.hasAttribute("required"),
      ariaRequired: a("aria-required"),
      tabindex: a("tabindex"),
      ariaHidden: a("aria-hidden"),
      ariaControls: a("aria-controls"),
      classes: (a("class") ?? "").split(/\s+/).filter(Boolean),
    };
  }),
);
const form = await page.evaluate(() => {
  const f = document.querySelector("form");
  return f ? { method: f.getAttribute("method"), hasAction: f.hasAttribute("action") } : null;
});
let combobox = null;
const first = page.locator('form [role="combobox"]').first();
if ((await first.count()) === 1) {
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(500);
  combobox = await page.evaluate(() => {
    const input = document.querySelector('form [role="combobox"]');
    const listId = input?.getAttribute("aria-controls");
    const list = listId ? document.getElementById(listId) : null;
    const up = [];
    for (let n = input?.parentElement, i = 0; n && i < 6; n = n.parentElement, i++) {
      up.push({ tag: n.tagName.toLowerCase(), classes: [...n.classList] });
    }
    return {
      listRole: list?.getAttribute("role") ?? null,
      listInsideForm: Boolean(list?.closest("form")),
      sameIdCount: listId ? document.querySelectorAll(`[id="${CSS.escape(listId)}"]`).length : 0,
      options: list
        ? [...list.querySelectorAll('[role="option"]')].slice(0, 5).map((o) => ({
            tag: o.tagName.toLowerCase(),
            classes: [...o.classList],
            insideControl: Boolean(o.closest("button, a, label, summary")),
          }))
        : [],
      ancestors: up,
    };
  });
}
console.log(JSON.stringify({ form, controls, combobox, refused: [...refused].sort() }, null, 2));
await browser.close();
