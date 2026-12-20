import type { DomDocument } from "../collect.js";
import type { DriverLocator, DriverPage, DriverRoute } from "../driver.js";

// A scripted stand-in for a Playwright page (NS-142). Each URL serves a stand-in DOM; `evaluate`
// runs the driver's in-page functions on it, and clicking submit moves to `afterSubmit`. Every
// browser action is recorded so tests can assert what the driver did, and in what order.

export type Action = { action: string; selector?: string; value?: unknown };

export type FakePage = DriverPage & {
  actions: Action[];
  navigations: { waitUntil: string; timeout: number }[];
  loadWaits: { state: string; timeout: number }[];
  routeHandler: () => ((route: DriverRoute) => Promise<void>) | null;
  popups: { closed: boolean }[];
  firePopup: () => void;
  closed: () => boolean;
  defaultTimeout: () => number | null;
  // Runs before the named action resolves (to close the driver mid-step, for instance).
  before: Map<string, () => Promise<void> | void>;
};

export const MAIN_FRAME = { frame: "main" };

export function fakePage(script: {
  pages: Record<string, () => DomDocument>;
  afterSubmit?: { url: string; page: () => DomDocument };
  // A server-side redirect: loading the key ends on the value (page.route never sees the hop).
  redirects?: Record<string, string>;
  submitButtons?: number;
  // A click the page handles itself (NS-494: a Lever suggestion row): true when it did, so the
  // click doesn't count as the submit press.
  onClick?: (selector: string) => boolean;
  // NS-600: a receipt the page's own script draws late. After the submit press, the `waits`-th
  // `waitForTimeout` swaps the page for this one (same address), as a client-rendered receipt would.
  drawnLate?: { waits: number; page: () => DomDocument };
}): FakePage {
  const actions: Action[] = [];
  // How each navigation waited and each `load` wait's limit (NS-460), apart from `actions` so the
  // tests that compare recorded actions exactly are unchanged.
  const navigations: { waitUntil: string; timeout: number }[] = [];
  const loadWaits: { state: string; timeout: number }[] = [];
  const before = new Map<string, () => Promise<void> | void>();
  const popupListeners: ((p: { close(): Promise<void> }) => void)[] = [];
  const popups: { closed: boolean }[] = [];
  let url = "about:blank";
  let dom: DomDocument | null = null;
  let handler: ((route: DriverRoute) => Promise<void>) | null = null;
  let isClosed = false;
  let timeoutMs: number | null = null;
  // NS-600: how many waits the page has seen since the submit press, or null before it.
  let waitsSinceSubmit: number | null = null;

  const step = async (action: string, selector?: string, value?: unknown) => {
    await before.get(action)?.();
    if (isClosed) throw new Error("Target page, context or browser has been closed");
    actions.push({
      action,
      ...(selector === undefined ? {} : { selector }),
      ...(value === undefined ? {} : { value }),
    });
  };

  // The stand-in elements a `[name="…"]` or `[id="…"]` selector finds (NS-316: the general
  // filler finds a control by name, else by id).
  const matching = (selector: string) => {
    const by = /\[(name|id)="([^"]*)"\]$/.exec(selector);
    if (!by || !dom) return null;
    const found = [];
    for (const form of Array.from(dom.forms)) {
      for (const e of Array.from(form.elements))
        if (e.getAttribute(by[1] ?? "") === by[2]) found.push(e);
    }
    return found;
  };
  const locator = (selector: string): DriverLocator => ({
    nth: (i) => locator(`${selector} >> nth=${i}`),
    locator: (inner) => locator(`${selector} >> ${inner}`),
    count: async () => {
      await step("count", selector);
      // The page's forms, or the form's submit buttons.
      if (selector === "xpath=//form") return dom?.forms.length ?? 0;
      if (selector === 'button[type="submit"], input[type="submit"], button:not([type])') {
        return dom?.forms.length ? (script.submitButtons ?? 1) : 0;
      }
      // Lever's suggestion rows (NS-494), from a form that lists them.
      if (selector.endsWith(">> .dropdown-location")) {
        const form = dom?.forms[0] as
          | { querySelectorAll?(s: string): ArrayLike<unknown> }
          | undefined;
        return Array.from(form?.querySelectorAll?.(".dropdown-location") ?? []).length;
      }
      // A field found by name or id: how many of the forms' elements have it.
      const found = matching(selector);
      if (found) return found.length;
      return script.submitButtons ?? 1;
    },
    // Typing and picking change the stand-in element too, so a read-back sees them.
    fill: async (value) => {
      await step("fill", selector, value);
      for (const e of matching(selector) ?? []) (e as { value?: string }).value = value;
    },
    // Typing a key at a time ends with the same value as a fill (NS-494).
    pressSequentially: async (text) => {
      await step("pressSequentially", selector, text);
      for (const e of matching(selector) ?? []) (e as { value?: string }).value = text;
    },
    selectOption: async (values) => {
      await step("selectOption", selector, values);
      for (const e of matching(selector) ?? []) {
        for (const o of Array.from(e.options ?? [])) {
          (o as { selected?: boolean }).selected = values.some((v) => v.label === o.text);
        }
      }
      return [];
    },
    setInputFiles: async (files) =>
      step(
        "setInputFiles",
        selector,
        files.map((f) => ({ name: f.name, mimeType: f.mimeType, bytes: f.buffer.length })),
      ),
    click: async () => {
      await step("click", selector);
      if (script.onClick?.(selector)) return;
      if (script.afterSubmit) {
        url = script.afterSubmit.url;
        dom = script.afterSubmit.page();
        waitsSinceSubmit = 0;
      }
    },
  });

  return {
    actions,
    navigations,
    loadWaits,
    before,
    popups,
    routeHandler: () => handler,
    closed: () => isClosed,
    defaultTimeout: () => timeoutMs,
    setDefaultTimeout: (ms) => {
      timeoutMs = ms;
    },
    firePopup: () => {
      const popup = { closed: false };
      popups.push(popup);
      for (const listener of popupListeners) {
        listener({
          close: async () => {
            popup.closed = true;
          },
        });
      }
    },
    goto: async (to, options) => {
      navigations.push({ waitUntil: options.waitUntil, timeout: options.timeout });
      await step("goto", undefined, to);
      const landed = script.redirects?.[to] ?? to;
      const page = script.pages[landed];
      if (!page) throw new Error(`no synthetic page at ${landed}`);
      url = landed;
      dom = page();
      return null;
    },
    url: () => url,
    evaluate: async <R, Arg>(fn: (arg: Arg) => R, arg: Arg): Promise<R> => {
      await step("evaluate", undefined, fn.name);
      if (dom === null) throw new Error("nothing loaded");
      // The in-page functions take the document as an optional second argument (tests only).
      return (fn as unknown as (a: Arg, d: DomDocument) => R)(arg, dom);
    },
    content: async () => {
      await step("content");
      return `<html><body>synthetic page at ${url}</body></html>`;
    },
    screenshot: async () => {
      await step("screenshot");
      return Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    },
    route: async (pattern, h) => {
      await step("route", pattern);
      handler = h;
      return null;
    },
    mainFrame: () => MAIN_FRAME,
    locator,
    waitForLoadState: async (state, options) => {
      loadWaits.push({ state, timeout: options.timeout });
      return step("waitForLoadState", undefined, state);
    },
    // No real navigation happens: the page is already wherever the script put it.
    waitForURL: async () => step("waitForURL"),
    // No real time passes: the in-page reads that follow see the stand-in DOM as it is now.
    waitForTimeout: async (ms) => {
      await step("waitForTimeout", undefined, ms);
      if (waitsSinceSubmit === null || !script.drawnLate) return;
      waitsSinceSubmit += 1;
      if (waitsSinceSubmit === script.drawnLate.waits) dom = script.drawnLate.page();
    },
    on: (_event, listener) => {
      popupListeners.push(listener);
      return null;
    },
    close: async () => {
      isClosed = true;
      actions.push({ action: "close" });
    },
  };
}

// A route for one request, recording whether the driver aborted it or let it through.
export function fakeRoute(
  url: string,
  navigation: boolean,
  frame: unknown = MAIN_FRAME,
  method = "GET",
) {
  const result = { aborted: null as string | null, fellBack: false };
  const route: DriverRoute = {
    request: () => ({
      method: () => method,
      url: () => url,
      isNavigationRequest: () => navigation,
      frame: () => frame,
    }),
    abort: async (code) => {
      result.aborted = code ?? "failed";
    },
    fallback: async () => {
      result.fellBack = true;
    },
  };
  return { route, result };
}
