import { isIP } from "node:net";
import { describe, expect, it } from "vitest";
import {
  type AddressChecks,
  blockedRequest,
  createGenericDriver,
  genericChoose,
  genericValueOf,
} from "./generic-browser.js";
import { doc, el, type FakeElement } from "./test/dom.js";
import { fakePage, fakeRoute } from "./test/page.js";

// The general filler's browser driver (NS-316 slice 7b) on the fake page and stand-in DOM. No
// browser, no network. Synthetic pages only.

const HOST = "careers.example.com";
const APPLY = `https://${HOST}/jobs/42/apply`;

// Stand-in address rules: 10.x and 127.x are not public; every host resolves publicly unless named.
const checks = (over: Partial<AddressChecks> = {}): AddressChecks => ({
  isPublicAddress: (a) =>
    isIP(a) !== 0 && !a.startsWith("10.") && !a.startsWith("127.") && a !== "::1",
  resolvesPublic: async () => true,
  prohibited: () => false,
  ...over,
});

const form = () => [
  el("input", { name: "first", type: "text", required: "" }, { label: "First name" }),
  el(
    "select",
    { name: "auth" },
    {
      options: [
        ["", "Choose"],
        ["y", "Yes"],
        ["n", "No"],
      ],
    },
  ),
  el("input", { type: "radio", name: "sponsor" }, { label: "Yes" }),
  el("input", { type: "radio", name: "sponsor" }, { label: "No" }),
  el("input", { name: "cv", type: "file" }, { label: "Resume" }),
  el("button", { type: "submit" }),
];
const page = (elements: () => FakeElement[] = form, after?: () => ReturnType<typeof doc>) =>
  fakePage({
    pages: { [APPLY]: () => doc([elements()], { formAttrs: { method: "post" } }) },
    ...(after ? { afterSubmit: { url: `https://${HOST}/thanks`, page: after } } : {}),
  });

const FILLS = [
  { locator: "first", kind: "text" as const, value: "Ada", optionIndex: null },
  { locator: "auth", kind: "select" as const, value: "Yes", optionIndex: 0 },
  { locator: "sponsor", kind: "radio_group" as const, value: "No", optionIndex: 1 },
];
const UPLOADS = [
  { locator: "cv", fileName: "Test-Person-resume.pdf", bytes: new Uint8Array([1, 2]) },
];

describe("open", () => {
  it("reads the form as the general filler's page", async () => {
    const driver = createGenericDriver({ page: page(), host: HOST, checks: checks() });
    const state = await driver.open(APPLY);
    expect(state.kind === "form" && state.page.fields.map((f) => [f.locator, f.kind])).toEqual([
      ["first", "text"],
      ["auth", "select"],
      ["sponsor", "radio_group"],
      ["cv", "file"],
    ]);
  });

  it("refuses an apply URL off its host, a prohibited host, or one that doesn't resolve publicly, before loading anything", async () => {
    const tries = [
      [`https://elsewhere.example.com/apply`, checks()],
      [APPLY, checks({ prohibited: () => true })],
      [APPLY, checks({ resolvesPublic: async () => false })],
    ] as const;
    for (const [url, c] of tries) {
      const p = page();
      const driver = createGenericDriver({ page: p, host: HOST, checks: c });
      await expect(driver.open(url)).rejects.toThrow();
      expect(p.actions.some((a) => a.action === "goto")).toBe(false);
    }
  });

  it("reports a form that needs a place locator as another page, not a form", async () => {
    const driver = createGenericDriver({
      page: page(() => [el("input", { type: "text" }), el("button", { type: "submit" })]),
      host: HOST,
      checks: checks(),
    });
    expect(await driver.open(APPLY)).toEqual({ kind: "page", url: APPLY });
  });

  it("reports a form with two submit buttons as another page", async () => {
    const driver = createGenericDriver({
      page: page(() => [...form(), el("button", { type: "submit" })]),
      host: HOST,
      checks: checks(),
    });
    expect((await driver.open(APPLY)).kind).toBe("page");
  });
});

describe("the page's requests", () => {
  it("aborts a request to a private address or localhost from any frame, and a navigation off the host", async () => {
    const p = page();
    await createGenericDriver({ page: p, host: HOST, checks: checks() }).open(APPLY);
    const handler = p.routeHandler();
    if (!handler) throw new Error("no route");
    const outcomes = [];
    for (const [url, nav, frame] of [
      ["http://10.0.0.5/admin", false, { frame: "iframe" }],
      ["https://localhost:7233/", false, undefined],
      ["https://api.localhost/", false, undefined],
      ["http://[::1]/", false, undefined],
      ["https://cdn.example.net/app.js", false, undefined],
      ["https://evil.example.net/", true, undefined],
      [`https://${HOST}/next`, true, undefined],
    ] as const) {
      const { route, result } = fakeRoute(url, nav, frame);
      await handler(route);
      outcomes.push(result.aborted === null ? "through" : "aborted");
    }
    expect(outcomes).toEqual([
      "aborted",
      "aborted",
      "aborted",
      "aborted",
      "through",
      "aborted",
      "through",
    ]);
  });

  it("aborts a main-frame navigation once its host stops resolving to public addresses", async () => {
    let publicNow = true;
    const p = page();
    await createGenericDriver({
      page: p,
      host: HOST,
      checks: checks({ resolvesPublic: async () => publicNow }),
    }).open(APPLY);
    publicNow = false;
    const { route, result } = fakeRoute(`https://${HOST}/next`, true);
    await p.routeHandler()?.(route);
    expect(result.aborted).toBe("blockedbyclient");
  });
});

describe("fillAndSubmit", () => {
  it("fills each approved value, attaches the resume, reads them back and presses submit once", async () => {
    const p = page(form, () => doc([[]], { text: "Thanks for applying" }));
    const driver = createGenericDriver({ page: p, host: HOST, checks: checks() });
    await driver.open(APPLY);
    const after = await driver.fillAndSubmit(FILLS, UPLOADS);
    expect([
      after,
      p.actions.filter((a) =>
        ["fill", "selectOption", "setInputFiles", "click"].includes(a.action),
      ),
    ]).toEqual([
      { kind: "page", url: `https://${HOST}/thanks` },
      [
        { action: "fill", selector: 'xpath=//form >> nth=0 >> [name="first"]', value: "Ada" },
        {
          action: "selectOption",
          selector: 'xpath=//form >> nth=0 >> [name="auth"]',
          value: [{ label: "Yes" }],
        },
        {
          action: "setInputFiles",
          selector: 'xpath=//form >> nth=0 >> [name="cv"]',
          value: [{ name: "Test-Person-resume.pdf", mimeType: "application/pdf", bytes: 2 }],
        },
        {
          action: "click",
          selector:
            'xpath=//form >> nth=0 >> button[type="submit"], input[type="submit"], button:not([type])',
        },
      ],
    ]);
  });

  it("presses nothing when a value doesn't read back as approved", async () => {
    // The page's script throws away what is typed: the name field never takes a value.
    const p = page(() => {
      const [first, ...rest] = form();
      if (first) {
        Object.defineProperty(first, "value", { get: () => "", set: () => {} });
      }
      return [first as FakeElement, ...rest];
    });
    const driver = createGenericDriver({ page: p, host: HOST, checks: checks() });
    await driver.open(APPLY);
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/approved value/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("presses nothing when the form changed since it was opened", async () => {
    let extra = false;
    const p = fakePage({
      pages: {
        [APPLY]: () =>
          doc([extra ? [...form(), el("input", { name: "new", type: "text" })] : form()], {
            formAttrs: { method: "post" },
          }),
      },
    });
    const driver = createGenericDriver({ page: p, host: HOST, checks: checks() });
    await driver.open(APPLY);
    extra = true;
    await p.goto(APPLY, { waitUntil: "load", timeout: 1 });
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/changed/);
    expect(p.actions.some((a) => a.action === "fill" || a.action === "click")).toBe(false);
  });

  it("does nothing after close", async () => {
    const p = page();
    const driver = createGenericDriver({ page: p, host: HOST, checks: checks() });
    await driver.open(APPLY);
    await driver.close();
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/closed/);
  });
});

describe("the in-page helpers", () => {
  it("read a group's checked member and a select's chosen option by the reader's own places", () => {
    const yes = el("input", { type: "radio", name: "s" }, { label: "Yes" });
    const no = el("input", { type: "radio", name: "s" }, { label: "No", checked: true });
    const select = el("select", { name: "a" });
    select.options = [
      { text: "Choose", value: "" },
      { text: "A", value: "a", disabled: true },
      { text: "B", value: "b", selected: true },
    ] as { text: string; value: string }[];
    const d = doc([[yes, no, select]]);
    expect([
      genericValueOf({ formIndex: 0, locator: "s" }, d),
      genericValueOf({ formIndex: 0, locator: "a" }, d),
    ]).toEqual([
      { count: 2, text: null, chosen: [1] },
      { count: 1, text: null, chosen: [0] },
    ]);
  });

  it("checks exactly the chosen member of a checkbox group", () => {
    const a = el("input", { type: "checkbox", name: "c" }, { label: "A", checked: true });
    const b = el("input", { type: "checkbox", name: "c" }, { label: "B" });
    const d = doc([[a, b]]);
    expect([
      genericChoose({ formIndex: 0, locator: "c", index: 1 }, d),
      a.checked,
      b.checked,
    ]).toEqual([2, false, true]);
  });

  it("run from their own source alone, as Playwright sends them into the page", () => {
    const d = doc([[el("input", { name: "x" })]]);
    for (const fn of [genericValueOf, genericChoose] as ((a: unknown, d: unknown) => unknown)[]) {
      const isolated = new Function("a", "d", `return (${fn.toString()})(a, d);`) as (
        a: unknown,
        d: unknown,
      ) => unknown;
      const arg = { formIndex: 0, locator: "x", index: 0 };
      expect(isolated(arg, d)).toEqual(fn(arg, d));
    }
  });
});

describe("blockedRequest", () => {
  it("lets a public host or a non-web scheme through", () => {
    const isPublic = (a: string) => !a.startsWith("10.");
    expect(
      ["https://cdn.example.net/a.js", "data:text/plain,x", "https://203.0.113.1/x"].map((u) =>
        blockedRequest(u, isPublic),
      ),
    ).toEqual([false, false, false]);
  });

  it("blocks an address the rule calls private, localhost, and a URL it can't read", () => {
    const isPublic = (a: string) => !a.startsWith("10.");
    expect(
      ["http://10.1.2.3/", "https://LOCALHOST./", "not a url"].map((u) =>
        blockedRequest(u, isPublic),
      ),
    ).toEqual([true, true, true]);
  });
});
