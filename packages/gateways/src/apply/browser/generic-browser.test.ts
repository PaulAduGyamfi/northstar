import { isIP } from "node:net";
import { describe, expect, it } from "vitest";
import type { OracleLocator, OraclePage } from "../accounts/oracle-site.js";
import type { WorkdayLocator, WorkdayPage } from "../accounts/workday-site.js";
import { DriverError, type DriverRoute } from "./driver.js";
import {
  type AddressChecks,
  blockedRequest,
  createGenericDriver,
  type GuardContext,
  type GuardWebSocket,
  genericChoose,
  genericValueOf,
  LIVE_CHECK_MS,
} from "./generic-browser.js";
import { LOAD_SETTLE_MS } from "./navigation.js";
import { doc, el, type FakeElement } from "./test/dom.js";
import { fakePage, fakeRoute } from "./test/page.js";

// The general filler's browser driver (NS-316 slice 7b) on the fake page and stand-in DOM. No
// browser, no network. Synthetic pages only.

// A stand-in browser context: it records the request and WebSocket guards the driver installs.
type FakeContext = GuardContext & {
  handler: () => ((route: DriverRoute) => Promise<void>) | null;
  wsHandler: () => ((ws: GuardWebSocket) => Promise<void> | void) | null;
};
function fakeContext(): FakeContext {
  let handler: ((route: DriverRoute) => Promise<void>) | null = null;
  let wsHandler: ((ws: GuardWebSocket) => Promise<void> | void) | null = null;
  return {
    route: async (_url, h) => {
      handler = h;
    },
    routeWebSocket: async (_url, h) => {
      wsHandler = h;
    },
    handler: () => handler,
    wsHandler: () => wsHandler,
  };
}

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
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(),
      host: HOST,
      checks: checks(),
    });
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
      const driver = createGenericDriver({
        context: fakeContext(),
        page: p,
        host: HOST,
        checks: c,
      });
      await expect(driver.open(url)).rejects.toThrow();
      expect(p.actions.some((a) => a.action === "goto")).toBe(false);
    }
  });

  it("never loads a site Paul applies to himself, even with every port saying yes (NS-393)", async () => {
    for (const [host, url] of [
      ["www.google.com", "https://www.google.com/about/careers/applications/jobs/results/1-x/"],
      ["apply.deloitte.com", "https://apply.deloitte.com/careers/JobDetail/x/1"],
      ["jobs.apple.com", "https://jobs.apple.com/en-us/details/1/backend-engineer"],
    ] as const) {
      const p = page();
      const driver = createGenericDriver({
        context: fakeContext(),
        page: p,
        host,
        checks: checks(),
      });
      await expect(driver.open(url)).rejects.toThrow("a site Paul applies to himself");
      expect(p.actions.some((a) => a.action === "goto")).toBe(false);
    }
  });

  it("reports a form that needs a place locator as another page, not a form", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(() => [el("input", { type: "text" }), el("button", { type: "submit" })]),
      host: HOST,
      checks: checks(),
    });
    expect(await driver.open(APPLY)).toEqual({ kind: "page", url: APPLY });
  });

  it("reports a form with two submit buttons as another page", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(() => [...form(), el("button", { type: "submit" })]),
      host: HOST,
      checks: checks(),
    });
    expect((await driver.open(APPLY)).kind).toBe("page");
  });
});

describe("pageProblem (NS-461)", () => {
  it("names why the last open answered another page, and clears it on the next open", async () => {
    let shown = [el("input", { type: "text" }), el("button", { type: "submit" })];
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(() => shown),
      host: HOST,
      checks: checks(),
    });
    expect(await driver.pageProblem?.()).toBeNull();
    await driver.open(APPLY);
    expect(await driver.pageProblem?.()).toBe("unnamed_fields");
    shown = form();
    await driver.open(APPLY);
    expect(await driver.pageProblem?.()).toBeNull();
  });
});

describe("open refuses what it can't fill", () => {
  it("reports a form with a named dropdown it can't fill as another page, never a form without it", async () => {
    const combo = el("input", { name: "country", role: "combobox", required: "" });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(() => [...form().slice(0, -1), combo, el("button", { type: "submit" })]),
      host: HOST,
      checks: checks(),
    });
    expect((await driver.open(APPLY)).kind).toBe("page");
  });

  it("reports a form whose two text fields share a name as another page, since only their place tells them apart", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(() => [
        el("input", { name: "x", type: "text" }),
        el("input", { name: "x", type: "text" }),
        el("button", { type: "submit" }),
      ]),
      host: HOST,
      checks: checks(),
    });
    expect((await driver.open(APPLY)).kind).toBe("page");
  });
});

describe("the page's requests", () => {
  it("guards the whole browser context, not the page alone, so a popup's requests are covered too", async () => {
    const context = fakeContext();
    const p = page();
    await createGenericDriver({ context, page: p, host: HOST, checks: checks() }).open(APPLY);
    expect([context.handler() !== null, context.wsHandler() !== null, p.routeHandler()]).toEqual([
      true,
      true,
      null,
    ]);
  });

  it("aborts a request to a private address, localhost or a name that resolves privately, from any frame, and a navigation off the host", async () => {
    const context = fakeContext();
    // A name that points at a private address (a wildcard DNS name, an attacker's own record).
    const privateName = "127.0.0.1.wildcard.example.net";
    await createGenericDriver({
      context,
      page: page(),
      host: HOST,
      checks: checks({ resolvesPublic: async (name) => name !== privateName }),
    }).open(APPLY);
    const handler = context.handler();
    if (!handler) throw new Error("no route");
    const outcomes = [];
    for (const [url, nav, frame] of [
      ["http://10.0.0.5/admin", false, { frame: "iframe" }],
      ["https://localhost:7233/", false, undefined],
      ["https://api.localhost/", false, undefined],
      ["http://[::1]/", false, undefined],
      ["http://2130706433/", false, undefined],
      ["http://0x7f.1/", false, undefined],
      [`https://${privateName}/x`, false, { frame: "iframe" }],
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
      "aborted",
      "aborted",
      "aborted",
      "through",
      "aborted",
      "through",
    ]);
  });

  it("blocks any new host name once a session has looked up 500", async () => {
    const context = fakeContext();
    await createGenericDriver({ context, page: page(), host: HOST, checks: checks() }).open(APPLY);
    let aborted = 0;
    for (let i = 0; i <= 500; i++) {
      const { route, result } = fakeRoute(`https://n${i}.example.net/x`, false);
      await context.handler()?.(route);
      if (result.aborted !== null) aborted++;
    }
    expect(aborted).toBe(1);
  });

  it("closes a WebSocket to a private address and lets a public one connect", async () => {
    const context = fakeContext();
    await createGenericDriver({ context, page: page(), host: HOST, checks: checks() }).open(APPLY);
    const outcomes = [];
    for (const url of ["ws://127.0.0.1:8787/", "wss://[::1]/", "wss://live.example.net/s"]) {
      const seen = { connected: false, closed: false };
      await context.wsHandler()?.({
        url: () => url,
        connectToServer: () => {
          seen.connected = true;
        },
        close: async () => {
          seen.closed = true;
        },
      });
      outcomes.push(seen.connected ? "connected" : seen.closed ? "closed" : "nothing");
    }
    expect(outcomes).toEqual(["closed", "closed", "connected"]);
  });

  it("aborts a main-frame navigation when its host doesn't resolve to public addresses", async () => {
    let publicNow = true;
    const context = fakeContext();
    await createGenericDriver({
      context,
      page: page(),
      host: HOST,
      // `open` asks for the apply host itself; the guard asks once per name, from its first request.
      checks: checks({ resolvesPublic: async () => publicNow }),
    }).open(APPLY);
    publicNow = false;
    const { route, result } = fakeRoute(`https://${HOST}/next`, true);
    await context.handler()?.(route);
    expect(result.aborted).toBe("blockedbyclient");
  });

  it("aborts a get form's native submit from the first value typed, so answers never go in the URL", async () => {
    const context = fakeContext();
    const p = fakePage({
      pages: { [APPLY]: () => doc([form()], { formAttrs: { method: "get" } }) },
    });
    const driver = createGenericDriver({ context, page: p, host: HOST, checks: checks() });
    await driver.open(APPLY);
    const outcomes: string[] = [];
    // A page script submits the form natively as the first value is typed.
    p.before.set("fill", async () => {
      const { route, result } = fakeRoute(`${APPLY}?first=Ada`, true);
      await context.handler()?.(route);
      outcomes.push(result.aborted === null ? "through" : "aborted");
    });
    await driver.fillAndSubmit(FILLS, UPLOADS).catch(() => {});
    expect(outcomes).toEqual(["aborted"]);
  });
});

describe("fillAndSubmit", () => {
  it("fills each approved value, attaches the resume, reads them back and presses submit once", async () => {
    const p = page(form, () => doc([], { text: "Thanks for applying" }));
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    const after = await driver.fillAndSubmit(FILLS, UPLOADS);
    expect([
      after,
      p.actions.filter((a) =>
        ["fill", "selectOption", "setInputFiles", "click"].includes(a.action),
      ),
    ]).toEqual([
      {
        kind: "page",
        url: `https://${HOST}/thanks`,
        shown: {
          html: `<html><body>synthetic page at https://${HOST}/thanks</body></html>`,
          visibleText: "Thanks for applying",
          wordsBefore: "Apply for this job",
          formGone: true,
        },
      },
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
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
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
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    extra = true;
    await p.goto(APPLY, { waitUntil: "load", timeout: 1 });
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/changed/);
    expect(p.actions.some((a) => a.action === "fill" || a.action === "click")).toBe(false);
  });

  // A required one-box group whose page takes `required` off once the box is ticked (Lever's
  // "Stay Connected" acknowledgement, NS-493), placed before the submit button.
  const withAck = (dropOnTick: boolean) => () => {
    const ack = el(
      "input",
      { type: "checkbox", name: "ack", required: "" },
      { label: "I understand" },
    );
    const tick = ack.click;
    ack.click = () => {
      tick?.();
      if (dropOnTick) delete ack.attrs.required;
    };
    const fields = form();
    fields.splice(fields.length - 1, 0, ack);
    return { fields, ack };
  };
  const ACK_FILL = {
    locator: "ack",
    kind: "checkbox_group" as const,
    value: "I understand",
    optionIndex: 0,
  };

  it("presses submit once when a box group it ticked stops being required (NS-493)", async () => {
    const make = withAck(true);
    const p = page(
      () => make().fields,
      () => doc([], { text: "Thanks for applying" }),
    );
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    const after = await driver.fillAndSubmit([...FILLS, ACK_FILL], UPLOADS);
    expect([after.kind, p.actions.filter((a) => a.action === "click").length]).toEqual(["page", 1]);
  });

  // NS-498: a group of three boxes, one ticked already by the page; `stuck` never takes a tick.
  const severalForm = (stuck = -1) => {
    const labels = ["English", "French", "German"];
    const boxes = labels.map((label, i) => {
      const box = el("input", { type: "checkbox", name: "langs", required: "" }, { label });
      const tick = box.click;
      box.click = () => {
        if (i !== stuck) tick?.();
      };
      return box;
    });
    boxes[1]?.click?.();
    const fields = form();
    fields.splice(fields.length - 1, 0, ...boxes);
    return { fields, boxes };
  };
  const LANGS = {
    locator: "langs",
    kind: "checkbox_group" as const,
    value: "English\nGerman",
    optionIndex: null,
    optionIndexes: [0, 2],
  };

  it.each([
    ["ticks exactly the approved boxes and clears the others", -1],
    ["presses nothing when one approved box doesn't take its tick", 2],
  ])("%s (NS-498)", async (_name, stuck) => {
    let boxes: FakeElement[] = [];
    const p = page(
      () => {
        const built = severalForm(stuck);
        boxes = built.boxes;
        return built.fields;
      },
      () => doc([], { text: "Thanks for applying" }),
    );
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    const sent = driver.fillAndSubmit([...FILLS, LANGS], UPLOADS);
    const clicks = () => p.actions.filter((a) => a.action === "click").length;
    if (stuck === -1) {
      expect((await sent).kind).toBe("page");
      expect(boxes.map((b) => b.checked === true)).toEqual([true, false, true]);
      expect(clicks()).toBe(1);
    } else {
      await expect(sent).rejects.toThrow(/approved value/);
      expect(clicks()).toBe(0);
    }
  });

  it("presses nothing when a box group it didn't fill stops being required (NS-493)", async () => {
    let ack: FakeElement | null = null;
    const make = withAck(false);
    const p = page(() => {
      const built = make();
      ack = built.ack;
      return built.fields;
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    // A page script takes the flag off as the first value is typed; nothing ticks the box.
    p.before.set("fill", () => {
      if (ack) delete ack.attrs.required;
    });
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/changed/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("presses nothing when the form changes while it is being filled", async () => {
    let extra = false;
    const p = fakePage({
      pages: {
        [APPLY]: () =>
          doc([extra ? [...form(), el("input", { name: "new", type: "text" })] : form()], {
            formAttrs: { method: "post" },
          }),
      },
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    // A page script adds a field as the first value is typed.
    p.before.set("fill", async () => {
      if (extra) return;
      extra = true;
      await p.goto(APPLY, { waitUntil: "load", timeout: 1 });
    });
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow(/changed/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("does nothing after close", async () => {
    const p = page();
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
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
      genericChoose({ formIndex: 0, locator: "c", index: 1, expected: 2 }, d),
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
      const arg = { formIndex: 0, locator: "x", index: 0, expected: 1 };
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

describe("screenshot (NS-358)", () => {
  it("stops the driver, so a fill still running when the picture is taken never presses send", async () => {
    const p = page(form, () => doc([[]], { text: "Thanks for applying" }));
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    // The step timed out, and the gateway takes the picture while the fill is still at work.
    p.before.set("fill", async () => {
      await driver.screenshot?.();
    });
    await expect(driver.fillAndSubmit(FILLS, UPLOADS)).rejects.toThrow("the driver was closed");
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("takes the viewport as a PNG, and nothing once the driver is closed", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(),
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    const before = await driver.screenshot?.();
    await driver.close();
    expect([before && [...before], await driver.screenshot?.()]).toEqual([
      [0x89, 0x50, 0x4e, 0x47],
      null,
    ]);
  });
});

describe("the account view (NS-322 slice 3d-2b)", () => {
  const WORKDAY_HOST = "acme.wd5.myworkdayjobs.com";
  const WORKDAY_APPLY = `https://${WORKDAY_HOST}/External/job/Remote/Engineer_R1/apply`;

  // A stand-in for the real page as Workday's steps see it: it records every action and finds
  // nothing, so no recorded view is ever recognized.
  function accountPage(at: () => string) {
    const actions: string[] = [];
    // Keeps one action, then answers with the given value.
    const did =
      <T>(action: string, value: T) =>
      async (): Promise<T> => {
        actions.push(action);
        return value;
      };
    const locator = (selector: string): WorkdayLocator => ({
      count: did(`count ${selector}`, 0),
      nth: () => locator(selector),
      fill: did(`fill ${selector}`, undefined),
      inputValue: did(`inputValue ${selector}`, ""),
      click: did(`click ${selector}`, undefined),
      check: did(`check ${selector}`, undefined),
      isChecked: did(`isChecked ${selector}`, false),
      innerText: did(`innerText ${selector}`, ""),
      evaluate: async <R>() => {
        actions.push(`evaluate ${selector}`);
        return null as R;
      },
    });
    const stand: WorkdayPage = {
      url: at,
      locator,
      waitForTimeout: async () => void actions.push("wait"),
    };
    return { stand, actions };
  }

  const workdayDriver = (c: AddressChecks = checks(), withAccountPage = true) => {
    const p = fakePage({ pages: { [WORKDAY_APPLY]: () => doc([[]]) } });
    const account = accountPage(() => p.url());
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: WORKDAY_HOST,
      checks: c,
      ...(withAccountPage ? { accountPage: account.stand } : {}),
    });
    return { driver, page: p, account };
  };
  const gotos = (p: ReturnType<typeof fakePage>) => p.actions.filter((a) => a.action === "goto");

  it("answers Workday's site for the apply URL's own tenant, after loading that URL once", async () => {
    const { driver, page: p } = workdayDriver();
    const site = await driver.accountSite?.({
      applyUrl: WORKDAY_APPLY,
      tenantKey: "workday:acme",
    });
    expect([site?.ats, site?.tenantLabel, gotos(p).map((a) => a.value)]).toEqual([
      "Workday",
      "acme",
      [WORKDAY_APPLY],
    ]);
  });

  it("opens an account view once its document is parsed, giving load only the short settle", async () => {
    const { driver, page: p } = workdayDriver();
    await driver.accountSite?.({ applyUrl: WORKDAY_APPLY, tenantKey: "workday:acme" });
    const settles = p.loadWaits.filter((w) => w.state === "load");
    expect([
      p.navigations.map((n) => n.waitUntil),
      settles.length,
      settles.every((w) => w.timeout > 0 && w.timeout <= LOAD_SETTLE_MS),
    ]).toEqual([["domcontentloaded"], 1, true]);
  });

  it("refuses another tenant's account or a site that isn't Workday, loading nothing", async () => {
    const tries = [
      { applyUrl: WORKDAY_APPLY, tenantKey: "workday:globex" },
      { applyUrl: APPLY, tenantKey: "workday:acme" },
    ];
    for (const input of tries) {
      const { driver, page: p } = workdayDriver();
      await expect(driver.accountSite?.(input)).rejects.toThrow(DriverError);
      expect(gotos(p)).toEqual([]);
    }
  });

  it("holds the account view to the same host checks as the form, loading nothing on a refusal", async () => {
    for (const c of [
      checks({ prohibited: () => true }),
      checks({ resolvesPublic: async () => false }),
    ]) {
      const { driver, page: p } = workdayDriver(c);
      await expect(
        driver.accountSite?.({ applyUrl: WORKDAY_APPLY, tenantKey: "workday:acme" }),
      ).rejects.toThrow(DriverError);
      expect(gotos(p)).toEqual([]);
    }
  });

  it("has no account view without the account page, and loads nothing", async () => {
    const { driver, page: p } = workdayDriver(checks(), false);
    await expect(
      driver.accountSite?.({ applyUrl: WORKDAY_APPLY, tenantKey: "workday:acme" }),
    ).rejects.toThrow("the driver has no account view");
    expect(gotos(p)).toEqual([]);
  });

  it("starts no action on the account page once the driver is closed", async () => {
    const { driver, account } = workdayDriver();
    const site = await driver.accountSite?.({
      applyUrl: WORKDAY_APPLY,
      tenantKey: "workday:acme",
    });
    await driver.close();
    await site?.openSignUp().catch(() => null);
    expect(account.actions).toEqual([]);
  });
});

describe("the Oracle view of the same session (NS-391 slice 3d)", () => {
  const ORACLE_HOST = "acme.fa.us2.oraclecloud.com";
  const ORACLE_APPLY = `https://${ORACLE_HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
  function oracleStand(at: () => string) {
    const actions: string[] = [];
    const did =
      <T>(action: string, value: T) =>
      async (): Promise<T> => {
        actions.push(action);
        return value;
      };
    const locator = (selector: string): OracleLocator => ({
      count: did(`count ${selector}`, 0),
      nth: () => locator(selector),
      fill: did(`fill ${selector}`, undefined),
      inputValue: did(`inputValue ${selector}`, ""),
      click: did(`click ${selector}`, undefined),
      press: did(`press ${selector}`, undefined),
      isChecked: did(`isChecked ${selector}`, false),
      isVisible: did(`isVisible ${selector}`, false),
      getAttribute: did(`getAttribute ${selector}`, null),
      innerText: did(`innerText ${selector}`, ""),
      evaluate: async <R>() => {
        actions.push(`evaluate ${selector}`);
        return null as R;
      },
    });
    const stand: OraclePage = {
      url: at,
      locator,
      waitForTimeout: async () => void actions.push("wait"),
      evaluate: async <R, A>(_fn: (arg: A) => R, _arg: A) => {
        actions.push("evaluate page");
        return null as R;
      },
    };
    return { stand, actions };
  }
  const oracleDriver = (withPage = true) => {
    const p = fakePage({ pages: { [ORACLE_APPLY]: () => doc([[]]) } });
    const oracle = oracleStand(() => p.url());
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: ORACLE_HOST,
      checks: checks(),
      ...(withPage ? { oraclePage: oracle.stand } : {}),
    });
    return { driver, page: p, oracle };
  };
  const gotos = (p: ReturnType<typeof fakePage>) => p.actions.filter((a) => a.action === "goto");

  it("answers the Oracle site for the apply URL's own tenant, after loading that URL once", async () => {
    const { driver, page: p } = oracleDriver();
    const site = await driver.oracleSite?.({ applyUrl: ORACLE_APPLY, tenantKey: "oracle:acme" });
    expect([typeof site?.section, gotos(p).map((a) => a.value)]).toEqual([
      "function",
      [ORACLE_APPLY],
    ]);
  });

  it("refuses another tenant's site or a site that isn't Oracle's, loading nothing", async () => {
    for (const input of [
      { applyUrl: ORACLE_APPLY, tenantKey: "oracle:globex" },
      { applyUrl: APPLY, tenantKey: "oracle:acme" },
    ]) {
      const { driver, page: p } = oracleDriver();
      await expect(driver.oracleSite?.(input)).rejects.toThrow(DriverError);
      expect(gotos(p)).toEqual([]);
    }
  });

  it("has no Oracle view without the Oracle page, and loads nothing", async () => {
    const { driver, page: p } = oracleDriver(false);
    await expect(
      driver.oracleSite?.({ applyUrl: ORACLE_APPLY, tenantKey: "oracle:acme" }),
    ).rejects.toThrow("the driver has no Oracle view");
    expect(gotos(p)).toEqual([]);
  });

  it("starts no action on the Oracle page once the driver is closed", async () => {
    const { driver, oracle } = oracleDriver();
    const site = await driver.oracleSite?.({ applyUrl: ORACLE_APPLY, tenantKey: "oracle:acme" });
    await driver.close();
    await site?.section().catch(() => null);
    expect(oracle.actions).toEqual([]);
  });
});

describe("a later page after a press (NS-162, ADR-0034 item 6)", () => {
  const later = () =>
    doc(
      [
        [
          el("input", { name: "phone", type: "text", required: "" }, { label: "Phone number" }),
          el("button", { type: "submit" }),
        ],
      ],
      { formAttrs: { method: "post" } },
    );

  it("reports a form after the press as a form, read as open reads one", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(form, later),
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    const after = await driver.fillAndSubmit(FILLS, UPLOADS);
    expect(
      after.kind === "form" && [after.url, after.page.fields.map((f) => [f.locator, f.label])],
    ).toEqual([`https://${HOST}/thanks`, [["phone", "Phone number"]]]);
  });

  it("fills and presses the later form next, inside that form, with the checks before the click", async () => {
    const p = page(form, later);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    await driver.fillAndSubmit(FILLS, UPLOADS);
    await driver.fillAndSubmit(
      [{ locator: "phone", kind: "text", value: "+1 555 0100", optionIndex: null }],
      [],
    );
    expect([
      p.actions.filter((a) => a.action === "click").length,
      p.actions.filter((a) => a.action === "fill").at(-1),
    ]).toEqual([
      2,
      { action: "fill", selector: 'xpath=//form >> nth=0 >> [name="phone"]', value: "+1 555 0100" },
    ]);
  });

  it("still reports a page with no form as another page", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: page(form, () => doc([], { text: "Thanks for applying" })),
      host: HOST,
      checks: checks(),
    });
    await driver.open(APPLY);
    expect(await driver.fillAndSubmit(FILLS, UPLOADS)).toEqual({
      kind: "page",
      url: `https://${HOST}/thanks`,
      shown: {
        html: `<html><body>synthetic page at https://${HOST}/thanks</body></html>`,
        visibleText: "Thanks for applying",
        wordsBefore: "Apply for this job",
        formGone: true,
      },
    });
  });
});

it("discards mixed reads when a form mounts between two opening snapshots", async () => {
  let mounted = false;
  const p = fakePage({
    pages: {
      [APPLY]: () => doc(mounted ? [form()] : [], { formAttrs: { method: "post" } }),
    },
  });
  let reads = 0;
  p.before.set("evaluate", async () => {
    if (++reads !== 2) return;
    mounted = true;
    await p.goto(APPLY, { waitUntil: "load", timeout: 5 });
  });
  const driver = createGenericDriver({
    context: fakeContext(),
    page: p,
    host: HOST,
    checks: checks(),
  });
  expect((await driver.open(APPLY)).kind).toBe("form");
  expect(reads).toBe(4);
  expect(p.actions.some((a) => a.action === "click")).toBe(false);
});

describe("hosted posting identity", () => {
  const paths = [
    "https://jobs.lever.co/example/12345678-aaaa-4444-9999-111111111111/apply",
    "https://jobs.eu.lever.co/example/12345678-aaaa-4444-9999-111111111111/apply",
    "https://apply.workable.com/example/j/ABC123/apply/",
  ];
  it.each(paths)("rejects a same-host redirect and another posting's action at %s", async (url) => {
    const other = url.replace("/example/", "/other/");
    const body = () => doc([form()], { formAttrs: { method: "post" } });
    const host = new URL(url).hostname;
    for (const p of [
      fakePage({ pages: { [other]: body }, redirects: { [url]: other } }),
      fakePage({
        pages: { [url]: () => doc([form()], { formAttrs: { method: "post", action: other } }) },
      }),
      fakePage({ pages: { [url]: () => doc([form()], { formAttrs: { method: "get" } }) } }),
    ]) {
      const driver = createGenericDriver({
        context: fakeContext(),
        page: p,
        host,
        checks: checks(),
      });
      expect((await driver.open(url)).kind).toBe("page");
      expect(p.actions.some((a) => a.action === "fill" || a.action === "click")).toBe(false);
    }
  });
  it.each(paths)("names a same-host redirect to another posting at %s (NS-461)", async (url) => {
    const other = url.replace("/example/", "/other/");
    const body = () => doc([form()], { formAttrs: { method: "post" } });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: fakePage({ pages: { [other]: body }, redirects: { [url]: other } }),
      host: new URL(url).hostname,
      checks: checks(),
    });
    await driver.open(url);
    expect(await driver.pageProblem?.()).toBe("other_posting");
  });
  it.each(paths)("rechecks the action after the final gate at %s", async (url) => {
    let action = url;
    const p = fakePage({
      pages: { [url]: () => doc([form()], { formAttrs: { method: "post", action } }) },
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: new URL(url).hostname,
      checks: checks(),
    });
    expect((await driver.open(url)).kind).toBe("form");
    const swapAction = async () => {
      action = url.replace("/example/", "/other/");
      await p.goto(url, { waitUntil: "load", timeout: 5 });
    };
    await expect(driver.fillAndSubmit(FILLS, UPLOADS, swapAction)).rejects.toThrow(/form changed/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });
  it.each(paths)("refuses navigation during filling and rechecks at press on %s", async (url) => {
    const other = url.replace("/example/", "/other/");
    const context = fakeContext();
    const body = () => doc([form()], { formAttrs: { method: "post" } });
    const p = fakePage({ pages: { [url]: body, [other]: body } });
    const driver = createGenericDriver({
      context,
      page: p,
      host: new URL(url).hostname,
      checks: checks(),
    });
    expect((await driver.open(url)).kind).toBe("form");
    const { route, result } = fakeRoute(other, true);
    await context.handler()?.(route);
    expect(result.aborted).toBe("blockedbyclient");
    const changed = async () => {
      await p.goto(other, { waitUntil: "load", timeout: 5 });
    };
    await expect(driver.fillAndSubmit(FILLS, UPLOADS, changed)).rejects.toThrow(/page changed/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });
});

// NS-467: Lever's form (the recorded shape, `test/recorded.ts`) holds one hidden submit tied to its
// invisible hCaptcha and a shown `type="button"` #btn-submit reading "Submit application", whose
// own script sends the form. Only on Lever's host is that one visible button pressed.
describe("Lever's application form", () => {
  const LEVER_HOST = "jobs.lever.co";
  const LEVER_APPLY = `https://${LEVER_HOST}/example/12345678-aaaa-4444-9999-111111111111/apply`;
  const leverForm = (text = "Submit application") => [
    el("input", { name: "name", type: "text", required: "" }, { label: "Full name" }),
    el("div", { class: "h-captcha", id: "h-captcha" }),
    el("button", { type: "submit", id: "hcaptchaSubmitBtn", hidden: "" }),
    { ...el("button", { type: "button", id: "btn-submit" }), textContent: text },
  ];
  const hiddenFrame = () => ({
    ...el("iframe", { src: "https://newassets.hcaptcha.com/captcha/v1/abc/hcaptcha.html" }),
    parentElement: el("div", { style: "visibility: hidden" }),
  });
  const leverPage = (host: string, apply: string, elements = leverForm) =>
    fakePage({
      pages: {
        [apply]: () =>
          doc([elements()], { formAttrs: { method: "post" }, others: [hiddenFrame()] }),
      },
      afterSubmit: { url: `https://${host}/thanks`, page: () => doc([], { text: "Thanks" }) },
    });
  const NAME = [
    { locator: "name", kind: "text" as const, value: "Ada Example", optionIndex: null },
  ];

  it("fills the form and presses its one shown Submit application button", async () => {
    const p = leverPage(LEVER_HOST, LEVER_APPLY);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    expect((await driver.open(LEVER_APPLY)).kind).toBe("form");
    await driver.fillAndSubmit(NAME, []);
    expect(p.actions.filter((a) => a.action === "click")).toEqual([
      { action: "click", selector: 'xpath=//form >> nth=0 >> button[type="button"]#btn-submit' },
    ]);
  });

  // Lever's location lookup (NS-494): typed keys open its suggestions; a click on one writes the
  // place as Lever names it into the box and into the hidden `selectedLocation` field.
  function placePage(suggestions: string[], wrapped = false) {
    let shown = false;
    let box: FakeElement | null = null;
    let hidden: FakeElement | null = null;
    const rows = () =>
      suggestions.map((words) => ({
        ...el("div", { class: "dropdown-location" }),
        textContent: words,
        offsetParent: shown ? {} : null,
        // A row inside a button (NS-599's `bad` test) is no plain row.
        closest: () => (wrapped ? el("button", {}) : null),
        querySelectorAll: () => [],
      }));
    const p = fakePage({
      pages: {
        [LEVER_APPLY]: () => {
          box = el(
            "input",
            { name: "location", type: "text", class: "location-input" },
            { label: "Current location" },
          );
          hidden = el("input", { name: "selectedLocation", type: "hidden" });
          const page = doc([[...leverForm().slice(0, 1), box, hidden, ...leverForm().slice(1)]], {
            formAttrs: { method: "post" },
            others: [hiddenFrame()],
          });
          const form = page.forms[0];
          if (form) Object.assign(form, { querySelectorAll: () => (shown ? rows() : []) });
          return page;
        },
      },
      afterSubmit: { url: `https://${LEVER_HOST}/thanks`, page: () => doc([], { text: "Thanks" }) },
      // A click on a suggestion row picks it: the n-th shown row, by the driver's own selector.
      onClick: (selector) => {
        const at = /\.dropdown-location >> nth=(\d+)$/.exec(selector);
        if (!at || !box || !hidden) return false;
        const words = suggestions[Number(at[1])] ?? "";
        Object.assign(box, { value: words });
        Object.assign(hidden, { value: JSON.stringify({ name: words, id: "0123abcd" }) });
        shown = false;
        return true;
      },
    });
    p.before.set("pressSequentially", () => {
      shown = true;
    });
    return p;
  }
  const PLACE = [
    ...NAME,
    { locator: "location", kind: "text" as const, value: "Austin, TX", optionIndex: null },
  ];

  it("types the place a key at a time, clicks the one suggestion that is it, and presses submit once (NS-494)", async () => {
    const p = placePage(["Austin, MN, USA", "Austin, TX, USA"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    expect((await driver.open(LEVER_APPLY)).kind).toBe("form");
    await driver.fillAndSubmit(PLACE, []);
    expect(
      p.actions.filter((a) => a.action === "pressSequentially" || a.action === "click"),
    ).toEqual([
      {
        action: "pressSequentially",
        selector: 'xpath=//form >> nth=0 >> [name="location"]',
        value: "Austin, TX",
      },
      { action: "click", selector: "xpath=//form >> nth=0 >> .dropdown-location >> nth=1" },
      { action: "click", selector: 'xpath=//form >> nth=0 >> button[type="button"]#btn-submit' },
    ]);
  });

  it("types no key of a place holding a line break or tab, which would press Enter or move on (NS-494)", async () => {
    for (const value of ["Austin,\nTX", "Austin,\tTX"]) {
      const p = placePage(["Austin, TX, USA"]);
      const driver = createGenericDriver({
        context: fakeContext(),
        page: p,
        host: LEVER_HOST,
        checks: checks(),
      });
      await driver.open(LEVER_APPLY);
      const fills = [...NAME, { ...PLACE[1], value } as (typeof PLACE)[number]];
      await expect(driver.fillAndSubmit(fills, [])).rejects.toThrow(/value it can't type/);
      expect(p.actions.some((a) => a.action === "pressSequentially" || a.action === "click")).toBe(
        false,
      );
    }
  });

  it("presses nothing when two suggestions are the approved place (NS-494)", async () => {
    const p = placePage(["Austin, TX, USA", "Austin, TX"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await expect(driver.fillAndSubmit(PLACE, [])).rejects.toThrow(/no single match \(several\)/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("picks Lever's coded row for a place saved with its state's full name, then presses submit once (NS-495)", async () => {
    const p = placePage([
      "Springfield, Ohio, OH, USA",
      "Springfield, OH, USA",
      "Springfield, IL, USA",
    ]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    const fills = [...NAME, { ...PLACE[1], value: "Springfield, Ohio" } as (typeof PLACE)[number]];
    await driver.fillAndSubmit(fills, []);
    expect(p.actions.filter((a) => a.action === "click")).toEqual([
      { action: "click", selector: "xpath=//form >> nth=0 >> .dropdown-location >> nth=1" },
      { action: "click", selector: 'xpath=//form >> nth=0 >> button[type="button"]#btn-submit' },
    ]);
  });

  it("presses nothing for a place saved with its state's full name when only another state is offered (NS-495)", async () => {
    const p = placePage(["Springfield, IL, USA", "East Springfield, OH, USA"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    const fills = [...NAME, { ...PLACE[1], value: "Springfield, Ohio" } as (typeof PLACE)[number]];
    await expect(driver.fillAndSubmit(fills, [])).rejects.toThrow(/no single match \(none\)/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("takes the one row writing the same place another way, then presses submit once (NS-599)", async () => {
    const p = placePage(["Austin, MN, USA", "Austin, Texas, United States"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await driver.fillAndSubmit(PLACE, []);
    expect(p.actions.filter((a) => a.action === "click")).toEqual([
      { action: "click", selector: "xpath=//form >> nth=0 >> .dropdown-location >> nth=1" },
      { action: "click", selector: 'xpath=//form >> nth=0 >> button[type="button"]#btn-submit' },
    ]);
  });

  it("reads a list that is still changing again, and picks the place once it shows (NS-599)", async () => {
    const suggestions = ["Austin, MN, USA"];
    const p = placePage(suggestions);
    let waits = 0;
    p.before.set("waitForTimeout", () => {
      waits += 1;
      if (waits === 3) suggestions.splice(0, 1, "Austin, TX, USA");
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await driver.fillAndSubmit(PLACE, []);
    expect([
      p.actions.filter((a) => a.action === "pressSequentially").length,
      p.actions.filter((a) => a.action === "click"),
    ]).toEqual([
      1,
      [
        { action: "click", selector: "xpath=//form >> nth=0 >> .dropdown-location >> nth=0" },
        { action: "click", selector: 'xpath=//form >> nth=0 >> button[type="button"]#btn-submit' },
      ],
    ]);
  });

  it("types the place once more, then presses nothing when the list never shows it (NS-599)", async () => {
    const p = placePage(["Austin, MN, USA"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await expect(driver.fillAndSubmit(PLACE, [])).rejects.toThrow(/no single match \(none\)/);
    expect([
      p.actions.filter((a) => a.action === "pressSequentially").length,
      p.actions.some((a) => a.action === "click"),
    ]).toEqual([2, false]);
  });

  it("stops at once on a row that isn't a plain row, typing nothing more (NS-599)", async () => {
    const p = placePage(["Austin, TX, USA"], true);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await expect(driver.fillAndSubmit(PLACE, [])).rejects.toThrow(/no single match \(bad\)/);
    expect([
      p.actions.filter((a) => a.action === "pressSequentially").length,
      p.actions.filter((a) => a.action === "waitForTimeout").length,
      p.actions.some((a) => a.action === "click"),
    ]).toEqual([1, 0, false]);
  });

  it("presses nothing when no suggestion is the approved place (NS-494)", async () => {
    const p = placePage(["Austin, MN, USA", "East Austin, TX, USA"]);
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await expect(driver.fillAndSubmit(PLACE, [])).rejects.toThrow(/no single match \(none\)/);
    expect(p.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("refuses the same shape on any other host", async () => {
    const apply = `https://${HOST}/example/apply`;
    const driver = createGenericDriver({
      context: fakeContext(),
      page: leverPage(HOST, apply),
      host: HOST,
      checks: checks(),
    });
    expect(await driver.open(apply)).toEqual({ kind: "page", url: apply });
  });

  it("refuses Lever's form when its shown button says anything else", async () => {
    const driver = createGenericDriver({
      context: fakeContext(),
      page: leverPage(LEVER_HOST, LEVER_APPLY, () => leverForm("Apply")),
      host: LEVER_HOST,
      checks: checks(),
    });
    expect(await driver.open(LEVER_APPLY)).toEqual({ kind: "page", url: LEVER_APPLY });
  });

  it("reads a shown hCaptcha frame on Lever's form as a challenge, not a form", async () => {
    const shown = el("iframe", {
      src: "https://newassets.hcaptcha.com/captcha/v1/abc/hcaptcha.html",
    });
    const p = fakePage({
      pages: { [LEVER_APPLY]: () => doc([leverForm()], { others: [hiddenFrame(), shown] }) },
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    expect((await driver.open(LEVER_APPLY)).kind).toBe("challenge");
  });

  // The button pressed is decided when the form opens. A page script that changes which shape
  // the form has before the click presses nothing, in either direction.
  const ordinary = () => [
    el("input", { name: "name", type: "text", required: "" }, { label: "Full name" }),
    el("button", { type: "submit" }),
  ];
  it.each([
    ["an ordinary form that turns into Lever's shape", ordinary, leverForm],
    ["Lever's shape that turns into an ordinary form", leverForm, ordinary],
  ])("presses nothing when %s before the click", async (_name, first, then) => {
    let now = first;
    const p = fakePage({
      pages: {
        [LEVER_APPLY]: () =>
          doc([now()], { formAttrs: { method: "post" }, others: [hiddenFrame()] }),
      },
    });
    const driver = createGenericDriver({
      context: fakeContext(),
      page: p,
      host: LEVER_HOST,
      checks: checks(),
    });
    expect((await driver.open(LEVER_APPLY)).kind).toBe("form");
    now = then;
    await p.goto(LEVER_APPLY, { waitUntil: "load", timeout: 1 });
    await expect(driver.fillAndSubmit(NAME, [])).rejects.toThrow(/changed/);
    expect(p.actions.some((a) => a.action === "fill" || a.action === "click")).toBe(false);
  });

  // NS-480: Lever's script asks hCaptcha's service before it sends the form. Only those requests,
  // and only on Lever's host while the session is open, pass the guard's one-POST rule.
  it("lets hCaptcha's own requests through on Lever's host, and nothing else that isn't the form's POST", async () => {
    const context = fakeContext();
    const driver = createGenericDriver({
      context,
      page: leverPage(LEVER_HOST, LEVER_APPLY),
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    const handler = context.handler();
    if (!handler) throw new Error("no guard");
    const outcome = async (url: string, method: string) => {
      const { route, result } = fakeRoute(url, false, undefined, method);
      await handler(route);
      return result.aborted === null ? "through" : "aborted";
    };
    const before = [
      await outcome("https://api.hcaptcha.com/checksiteconfig?v=1", "POST"),
      await outcome("https://api.hcaptcha.com/getcaptcha/abc", "POST"),
      await outcome("https://hcaptcha.com.example.net/getcaptcha", "POST"),
      await outcome("http://api.hcaptcha.com/getcaptcha", "POST"),
      await outcome(`https://${LEVER_HOST}/example/track`, "POST"),
      await outcome("https://api.hcaptcha.com:8443/getcaptcha/abc", "POST"),
      await outcome("https://api.hcaptcha.com./getcaptcha/abc", "POST"),
    ];
    // A navigation to hCaptcha, even a frame's, is never let through as one of its requests.
    const navigation = fakeRoute(
      "https://api.hcaptcha.com/getcaptcha",
      true,
      { frame: "iframe" },
      "POST",
    );
    await handler(navigation.route);
    await driver.close();
    const after = await outcome("https://api.hcaptcha.com/getcaptcha/abc", "POST");
    expect([before, navigation.result.aborted !== null, after]).toEqual([
      ["through", "through", "aborted", "aborted", "aborted", "aborted", "aborted"],
      true,
      "aborted",
    ]);
  });

  it("stops letting hCaptcha's requests through once the driver is stopped for its last picture", async () => {
    const context = fakeContext();
    const driver = createGenericDriver({
      context,
      page: leverPage(LEVER_HOST, LEVER_APPLY),
      host: LEVER_HOST,
      checks: checks(),
    });
    await driver.open(LEVER_APPLY);
    await driver.screenshot?.();
    const handler = context.handler();
    if (!handler) throw new Error("no guard");
    const { route, result } = fakeRoute(
      "https://api.hcaptcha.com/getcaptcha/abc",
      false,
      undefined,
      "POST",
    );
    await handler(route);
    expect(result.aborted).toBe("blockedbyclient");
  });

  it("keeps hCaptcha's requests to the one-POST rule on any other hosted job site", async () => {
    const context = fakeContext();
    const apply = "https://apply.workable.com/example/j/ABC123DEF4/apply/";
    const driver = createGenericDriver({
      context,
      page: fakePage({ pages: { [apply]: () => doc([leverForm()]) } }),
      host: "apply.workable.com",
      checks: checks(),
    });
    await driver.open(apply);
    const handler = context.handler();
    if (!handler) throw new Error("no guard");
    const { route, result } = fakeRoute(
      "https://api.hcaptcha.com/getcaptcha/abc",
      false,
      undefined,
      "POST",
    );
    await handler(route);
    expect(result.aborted).toBe("blockedbyclient");
  });
});

// NS-602 pushes the check sooner but never lengthens it: the live window stays two minutes.
it("keeps the live check's window at two minutes", () => {
  expect(LIVE_CHECK_MS).toBe(120_000);
});
