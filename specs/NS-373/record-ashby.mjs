// NS-373: records the STRUCTURE of one public Ashby application page, so the driver's form-less
// Ashby reading is built on what the page really holds (spec, "Recording"). Paul allowed one
// recording on 2026-12-10 under NS-142 slice 3's limits. Run only with that OK:
//
//   cd packages/gateways && node ../../specs/NS-373/record-ashby.mjs \
//     https://jobs.ashbyhq.com/<org>/<posting uuid>/application [chromium path]
//
// What it does:
// - It opens the page in headless Chromium (playwright-core, the installed browser). It lets through
//   only GETs to Ashby's own hosts, and the page's two read-only GraphQL queries (ApiJobPosting and
//   ApiOrganizationFromHostedJobsPageName, each a document holding exactly that one query). Every other request is
//   aborted, and its method and host are printed.
// - It reads the application's structure: the container around the standard name field and its
//   ancestors, each control's tag, type, name, id, role, required and aria/tabindex attributes,
//   whether a label points at it, each button's words when they are one of Ashby's own fixed
//   words (else only their length), how each Yes/No button sits beside its hidden checkbox, the
//   combobox's aria wiring (never opened), and whether a reCAPTCHA script or badge is on the page.
// - It types nothing, chooses nothing, uploads nothing and presses nothing, so nothing is sent.
// - It prints JSON to the terminal only, never to a file. Labels and button text are left out
//   (only Ashby's fixed button words), but names, ids and the Yes/No inputs' values are printed:
//   some are the company's option words and real question uuids. Each is replaced with a
//   synthetic one before anything goes in the fixture.
import { createRequire } from "node:module";

const { chromium } = createRequire(`${process.cwd()}/package.json`)("playwright-core");

const GET_HOSTS = new Set(["jobs.ashbyhq.com", "cdn.ashbyprd.com", "app.ashbyhq.com"]);
const QUERIES = new Set(["ApiJobPosting", "ApiOrganizationFromHostedJobsPageName"]);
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
      if (QUERIES.has(op) && onlyQuery) {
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
  // Ashby's own fixed words on its buttons; anything else is the company's text and is never kept.
  const FIXED = new Set([
    "Submit Application",
    "Submit application",
    "Submit",
    "Yes",
    "No",
    "Upload File",
    "Upload file",
    "Autofill from resume",
    "Remove",
    "Add",
  ]);
  const words = (e) => {
    const t = (e.textContent ?? "").replace(/\s+/g, " ").trim();
    return FIXED.has(t) ? t : `<${t.length} chars>`;
  };
  const attrsOf = (e, names) => {
    const out = {};
    for (const n of names) {
      const v = e.getAttribute(n);
      if (v !== null) out[n] = v;
    }
    return out;
  };
  const dataNames = (e) => e.getAttributeNames().filter((n) => n.startsWith("data-"));
  const name = document.querySelector('[name="_systemfield_name"]');
  // The ancestors of the name field, up to the body: tag, id, role, class tokens, data-* names.
  const chain = [];
  for (let n = name?.parentElement; n && n !== document.body; n = n.parentElement) {
    chain.push({
      tag: n.tagName.toLowerCase(),
      id: n.id || undefined,
      role: n.getAttribute("role") ?? undefined,
      classes: [...n.classList],
      data: dataNames(n),
    });
  }
  // The smallest ancestor that also holds the submit button: the application container.
  const buttons = [...document.querySelectorAll("button")];
  const submit = buttons.find((b) =>
    /^Submit( Application| application)?$/.test(b.textContent?.trim() ?? ""),
  );
  let container = name?.parentElement ?? null;
  while (container && submit && !container.contains(submit)) container = container.parentElement;
  const scope = container ?? document;
  const controls = [
    ...scope.querySelectorAll("input, select, textarea, button, [role='combobox']"),
  ].map((e) => ({
    tag: e.tagName.toLowerCase(),
    ...attrsOf(e, [
      "type",
      "name",
      "id",
      "role",
      "tabindex",
      "aria-hidden",
      "aria-required",
      "aria-pressed",
      "aria-checked",
      "aria-controls",
      "aria-expanded",
      "aria-autocomplete",
      "aria-haspopup",
      "aria-labelledby",
      "form",
    ]),
    required: e.hasAttribute("required"),
    classes: [...e.classList],
    labelled: e.id ? document.querySelector(`label[for="${CSS.escape(e.id)}"]`) !== null : false,
    inLabel: e.closest("label") !== null,
    words: e.tagName === "BUTTON" ? words(e) : undefined,
    shown: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length),
  }));
  // Each Yes/No pair: the nearest ancestor holding both buttons, and the inputs inside it.
  const yesNo = buttons
    .filter((b) => b.textContent?.trim() === "Yes")
    .map((yes) => {
      let box = yes.parentElement;
      while (
        box &&
        ![...box.querySelectorAll("button")].some((b) => b.textContent?.trim() === "No")
      )
        box = box.parentElement;
      const no = box
        ? [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === "No")
        : null;
      let group = box;
      while (group && group.querySelector("input") === null) group = group.parentElement;
      const inputs = group ? [...group.querySelectorAll("input")] : [];
      return {
        box: box ? { tag: box.tagName.toLowerCase(), classes: [...box.classList] } : null,
        yes: {
          ...attrsOf(yes, ["type", "aria-pressed", "role", "name", "value"]),
          classes: [...yes.classList],
        },
        no: no
          ? {
              ...attrsOf(no, ["type", "aria-pressed", "role", "name", "value"]),
              classes: [...no.classList],
            }
          : null,
        groupDepth: (() => {
          let d = 0;
          for (let n = box; n && n !== group; n = n.parentElement) d++;
          return d;
        })(),
        inputs: inputs.map((i) => ({
          ...attrsOf(i, ["type", "name", "id", "value", "tabindex", "aria-hidden"]),
          classes: [...i.classList],
          shown: !!(i.offsetWidth || i.offsetHeight || i.getClientRects().length),
        })),
      };
    });
  const scripts = [...document.querySelectorAll("script[src]")].map((s) => new URL(s.src).hostname);
  return {
    forms: document.querySelectorAll("form").length,
    containerFound: container !== null && container !== document.body,
    container: container
      ? {
          tag: container.tagName.toLowerCase(),
          id: container.id || undefined,
          role: container.getAttribute("role") ?? undefined,
          classes: [...container.classList],
          data: dataNames(container),
        }
      : null,
    chain,
    controls,
    yesNo,
    submit: submit
      ? {
          ...attrsOf(submit, ["type", "form", "disabled", "aria-disabled"]),
          classes: [...submit.classList],
          words: words(submit),
        }
      : null,
    recaptcha: {
      scriptHosts: [...new Set(scripts)],
      badge: document.querySelector(".grecaptcha-badge") !== null,
      grecaptcha: typeof window.grecaptcha !== "undefined",
      iframes: [...document.querySelectorAll("iframe")].map((f) =>
        f.src ? new URL(f.src).hostname : "",
      ),
    },
  };
});

// The combobox's own wiring, read without opening it: slice 3's limits allow no key press, so its
// list is never shown and no option is read.
const combobox = await page.evaluate(() => {
  const input = document.querySelector("[role='combobox']");
  if (!input) return null;
  const listId = input.getAttribute("aria-controls");
  return {
    attrs: Object.fromEntries(
      input
        .getAttributeNames()
        .filter(
          (n) => n.startsWith("aria-") || n === "role" || n === "type" || n === "autocomplete",
        )
        .map((n) => [n, input.getAttribute(n)]),
    ),
    listPresent: listId ? document.getElementById(listId) !== null : false,
  };
});
await browser.close();
console.log(
  JSON.stringify(
    { allowedQueries: [...allowedQueries], refused: [...refused].sort(), ...result, combobox },
    null,
    1,
  ),
);
