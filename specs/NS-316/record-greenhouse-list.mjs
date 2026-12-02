// NS-316: records the STRUCTURE of one Greenhouse dropdown's open option list, so the driver's
// option rule (`pickComboOption`) can be checked against the real board. Paul runs it himself, once,
// from his own shell (it types one letter into a live employer's page, which an agent may not do):
//
//   cd packages/gateways && node ../../specs/NS-316/record-greenhouse-list.mjs \
//     https://job-boards.greenhouse.io/<board>/jobs/<id> [chromium path] > recording.json
//
// What it does:
// - It opens the page in headless Chromium and lets only GET requests to job-boards.greenhouse.io,
//   boards.greenhouse.io and the page's two script hosts through; everything else is aborted and
//   printed.
// - It reads each form control's structure (tag, type, name, id, role, required flags, tabindex,
//   aria-hidden, aria-controls, class tokens).
// - It types one letter ("a") into the first combobox, waits up to 5 s for the list its
//   aria-controls names, reads that list's structure (its tag and role, the first five options'
//   tags, classes, child tags and the tags between each option and the list, and whether any sits
//   inside a control), then presses Escape. It chooses, uploads and submits nothing.
// - It prints JSON with no label, option text or posting text. Replace the company's question ids
//   with synthetic ones before committing anything from it.
import { createRequire } from "node:module";

// playwright-core from the package it belongs to (run from packages/gateways).
const { chromium } = createRequire(`${process.cwd()}/package.json`)("playwright-core");

const ALLOWED = new Set(["job-boards.greenhouse.io", "boards.greenhouse.io"]);
// Paul's second OK (2026-12-02): the page's two script hosts, GET only, for this one run.
const SCRIPT_HOSTS = new Set(["job-boards.cdn.greenhouse.io", "s2-recruiting.cdn.greenhouse.io"]);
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
  if (req.method() === "GET" && (ALLOWED.has(host) || SCRIPT_HOSTS.has(host)))
    return route.continue();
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
  // Paul's third OK (2026-12-02): type one letter, wait for the list, read its structure, close.
  await first.focus();
  await page.keyboard.type("a");
  await page
    .waitForFunction(
      () => {
        const id = document.querySelector('form [role="combobox"]')?.getAttribute("aria-controls");
        return Boolean(id && document.getElementById(id));
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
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
      ariaControls: listId ?? null,
      ariaExpanded: input?.getAttribute("aria-expanded") ?? null,
      optionCount: list ? list.querySelectorAll('[role="option"]').length : 0,
      options: list
        ? [...list.querySelectorAll('[role="option"]')].slice(0, 5).map((o) => ({
            tag: o.tagName.toLowerCase(),
            classes: [...o.classList],
            hasFormAttr: o.hasAttribute("form"),
            childTags: [...o.children].map((c) => c.tagName.toLowerCase()),
            insideControl: Boolean(o.closest("button, a, label, summary, input, select, textarea")),
            // Tags from the option up to the list, nothing else.
            pathToList: (() => {
              const tags = [];
              for (let n = o.parentElement; n && n !== list; n = n.parentElement)
                tags.push(n.tagName.toLowerCase());
              return tags;
            })(),
          }))
        : [],
      listTag: list?.tagName.toLowerCase() ?? null,
      ancestors: up,
    };
  });
}
// Close the list without choosing anything.
await page.keyboard.press("Escape").catch(() => {});
console.log(JSON.stringify({ form, controls, combobox, refused: [...refused].sort() }, null, 2));
await browser.close();
