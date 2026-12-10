// NS-373 slice 2: a second read-only recording of one public Ashby application page. Paul,
// 2026-12-10, "Allow both (Recommended)": keep each field entry's data-field-path (made synthetic
// in the fixture) and the uploader's place, and press one key in the location box so its own
// lookup (ApiAutocompleteGeoLocation) fills its list. Nothing is submitted. Run only with that OK:
//
//   cd packages/gateways && node ../../specs/NS-373/record-ashby-2.mjs \
//     https://jobs.ashbyhq.com/<org>/<posting uuid>/application [chromium path]
//
// What it does:
// - The same request filter as record-ashby.mjs, plus the location lookup after the key press.
// - It reads, per `.ashby-application-form-field-entry`: its data-field-path, its label element
//   (tag, classes, which control its `for` names, text length only, a required mark), and which
//   controls sit inside it. Also every control in the container outside any entry, with its
//   ancestors' classes (the "Autofill from resume" uploader).
// - It focuses the location box and presses one letter ("L"). It reads the list that shows:
//   its tag, role and id wiring, and each option's tag, role, classes, aria flags and text length.
//   It chooses nothing, types nothing else and presses nothing else.
// - It prints JSON to the terminal only. Names, ids and data-field-path values are printed, and
//   each is replaced with a synthetic one before anything goes in the fixture.
import { createRequire } from "node:module";

const { chromium } = createRequire(`${process.cwd()}/package.json`)("playwright-core");

const GET_HOSTS = new Set(["jobs.ashbyhq.com", "cdn.ashbyprd.com", "app.ashbyhq.com"]);
const QUERIES = new Set(["ApiJobPosting", "ApiOrganizationFromHostedJobsPageName"]);
// Paul allowed the location box's own lookup too, only after the one key press below.
const AFTER_PRESS = new Set(["ApiAutocompleteGeoLocation"]);
let pressed = false;
const url = process.argv[2];
if (!url || new URL(url).hostname !== "jobs.ashbyhq.com" || new URL(url).protocol !== "https:") {
  console.error("Give one https jobs.ashbyhq.com application URL.");
  process.exit(1);
}
const browser = await chromium.launch({
  executablePath: process.argv[3] ?? undefined,
});
const context = await browser.newContext({ serviceWorkers: "block" });
// page.route never sees WebSockets: close every one.
await context.routeWebSocket(/.*/, (ws) => ws.close());
// page.route sees only a redirect chain's first request: a page that ends off jobs.ashbyhq.com is
// refused below, before anything is read.
const page = await context.newPage();
const refused = new Set();
const allowedQueries = new Set();
await page.route("**/*", async (route) => {
  const req = route.request();
  const u = new URL(req.url());
  // GET to the GraphQL path only without a query in the URL, so no operation runs over GET.
  const graphGet = u.pathname === "/api/non-user-graphql" && u.searchParams.has("query");
  if (req.method() === "GET" && GET_HOSTS.has(u.hostname) && !graphGet) return route.continue();
  // The page's own read-only queries: an op on the allowed list whose document is a query.
  if (
    req.method() === "POST" &&
    u.hostname === "jobs.ashbyhq.com" &&
    u.pathname === "/api/non-user-graphql"
  ) {
    try {
      const body = JSON.parse(req.postData() ?? "{}");
      const op = body.operationName;
      const doc = String(body.query ?? "").trimStart();
      // Exactly one operation, a query named by the allowed op: a server runs the operation
      // operationName names, so a document holding a mutation or a second operation is refused.
      const onlyQuery =
        new RegExp(`^query\\s+${op}\\b`).test(doc) &&
        !/\b(mutation|subscription)\b/.test(doc) &&
        (doc.match(/\bquery\b/g) ?? []).length === 1;
      if ((QUERIES.has(op) || (pressed && AFTER_PRESS.has(op))) && onlyQuery) {
        allowedQueries.add(op);
        return route.continue();
      }
      refused.add(`POST graphql ${typeof op === "string" ? op : "?"}`);
    } catch {
      refused.add("POST graphql unreadable");
    }
    return route.abort();
  }
  refused.add(`${req.method()} ${u.hostname}`);
  return route.abort();
});
await page.goto(url, { waitUntil: "load", timeout: 45_000 });
// A redirect's later hops pass page.route unchecked: a page that ended anywhere else is never read.
if (new URL(page.url()).hostname !== "jobs.ashbyhq.com") {
  await browser.close();
  console.error("The page ended off jobs.ashbyhq.com; nothing was recorded.");
  process.exit(1);
}
await page.waitForSelector('[name="_systemfield_name"]', { timeout: 30_000 });
await page.waitForTimeout(1500);

const result = await page.evaluate(() => {
  const ATTRS = [
    "type",
    "name",
    "id",
    "role",
    "tabindex",
    "aria-hidden",
    "aria-required",
    "aria-pressed",
    "aria-controls",
    "aria-expanded",
    "aria-autocomplete",
    "aria-haspopup",
    "aria-labelledby",
    "aria-label",
    "form",
    "accept",
    "multiple",
  ];
  const attrsOf = (e, names) => {
    const out = {};
    for (const n of names) {
      const v = e.getAttribute(n);
      if (v !== null) out[n] = n === "aria-label" ? `<${v.length} chars>` : v;
    }
    return out;
  };
  const shown = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const name = document.querySelector('[name="_systemfield_name"]');
  const submit = [...document.querySelectorAll("button")].find((b) =>
    /^Submit( Application| application)?$/.test(b.textContent?.trim() ?? ""),
  );
  let container = name?.parentElement ?? null;
  while (container && submit && !container.contains(submit)) container = container.parentElement;
  const scope = container ?? document;
  const all = [...scope.querySelectorAll("input, select, textarea, button, [role='combobox']")];
  const index = (e) => all.indexOf(e);
  const formBox = document.querySelector(".ashby-application-form-container");
  const entries = [...document.querySelectorAll(".ashby-application-form-field-entry")].map(
    (en) => {
      const label = en.querySelector("label") ?? en.querySelector("[class*='question-title']");
      const forId = label?.getAttribute("for");
      const target = forId ? document.getElementById(forId) : null;
      const text = (label?.textContent ?? "").replace(/\s+/g, " ").trim();
      return {
        path: en.getAttribute("data-field-path"),
        entryId: en.hasAttribute("data-field-entry-id"),
        classes: [...en.classList],
        inFormBox: formBox?.contains(en) ?? false,
        label: label
          ? {
              tag: label.tagName.toLowerCase(),
              classes: [...label.classList],
              forControl: target ? index(target) : forId ? "missing" : null,
              textLength: text.length,
              endsWithStar: text.endsWith("*"),
              requiredClass: [...label.classList].some((c) => /required/i.test(c)),
            }
          : null,
        controls: [
          ...en.querySelectorAll("input, select, textarea, button, [role='combobox']"),
        ].map(index),
      };
    },
  );
  const inEntry = new Set(entries.flatMap((e) => e.controls));
  const outside = all
    .map((e, i) => ({ e, i }))
    .filter(({ i }) => !inEntry.has(i))
    .map(({ e, i }) => {
      const ancestors = [];
      for (let n = e.parentElement; n && n !== scope; n = n.parentElement) {
        ancestors.push({ tag: n.tagName.toLowerCase(), classes: [...n.classList] });
      }
      return {
        index: i,
        tag: e.tagName.toLowerCase(),
        ...attrsOf(e, ATTRS),
        classes: [...e.classList],
        inFormBox: formBox?.contains(e) ?? false,
        shown: shown(e),
        ancestors,
      };
    });
  return {
    forms: document.querySelectorAll("form").length,
    containerTag: container?.tagName.toLowerCase() ?? null,
    containerId: container?.id || null,
    controlCount: all.length,
    controls: all.map((e, i) => ({
      index: i,
      tag: e.tagName.toLowerCase(),
      ...attrsOf(e, ATTRS),
      required: e.hasAttribute("required"),
      shown: shown(e),
    })),
    entries,
    outside,
  };
});

// One key press in the location box, then its list as it shows.
const box = page.locator("[role='combobox']");
let list = null;
if ((await box.count()) === 1) {
  await box.focus();
  pressed = true;
  const lookup = page
    .waitForResponse((r) => (r.request().postData() ?? "").includes("ApiAutocompleteGeoLocation"), {
      timeout: 10_000,
    })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press("L");
  const answered = await lookup;
  await page.waitForTimeout(1500);
  list = await page.evaluate((answered) => {
    const input = document.querySelector("[role='combobox']");
    const listId = input?.getAttribute("aria-controls");
    const el = listId
      ? document.getElementById(listId)
      : document.querySelector("[role='listbox']");
    const opts = el ? [...el.querySelectorAll("[role='option'], li")] : [];
    return {
      lookupAnswered: answered,
      input: input
        ? Object.fromEntries(
            input
              .getAttributeNames()
              .filter((n) => n.startsWith("aria-") || n === "role")
              .map((n) => [n, input.getAttribute(n)]),
          )
        : null,
      listFound: el !== null,
      listIdOnce: listId ? document.querySelectorAll(`[id="${CSS.escape(listId)}"]`).length : 0,
      list: el
        ? {
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute("role"),
            classes: [...el.classList],
          }
        : null,
      listboxes: document.querySelectorAll("[role='listbox']").length,
      options: opts.slice(0, 10).map((o) => ({
        tag: o.tagName.toLowerCase(),
        role: o.getAttribute("role"),
        id: o.id ? "<set>" : null,
        classes: [...o.classList],
        selected: o.getAttribute("aria-selected"),
        textLength: (o.textContent ?? "").trim().length,
        children: o.children.length,
        inButtonOrLabel: o.closest("button, a, label") !== null,
        hasFormAttr: o.hasAttribute("form"),
      })),
      optionCount: opts.length,
    };
  }, answered);
}
await browser.close();
console.log(
  JSON.stringify(
    { allowedQueries: [...allowedQueries], refused: [...refused].sort(), ...result, list },
    null,
    1,
  ),
);
