import { describe, expect, it, vi } from "vitest";
import { ashby } from "../adapters/ashby.js";
import { greenhouse } from "../adapters/greenhouse.js";
import { lever } from "../adapters/lever.js";
import { isGreenhouseConfirmation } from "../greenhouse-confirmation.js";
import { APPLY_URLS, CONFIRMATIONS, FORMS, RESUME } from "../test/fixtures.js";
import { createPlaywrightDriver, DriverError, onHosts } from "./driver.js";
import { ASHBY_PAGE, doc, el, GREENHOUSE_PAGE, LEVER_PAGE } from "./test/dom.js";
import { fakePage, fakeRoute } from "./test/page.js";

// The Playwright form driver (NS-142) on a scripted page with synthetic forms. No browser.

const URL_GH = APPLY_URLS.greenhouse;
const DONE = CONFIRMATIONS.greenhouse.url;
const confirmation = () => doc([], { text: "Thank you for applying." });

const greenhouseDriver = (over: Parameters<typeof fakePage>[0] = { pages: {} }) => {
  const page = fakePage({
    pages: { [URL_GH]: GREENHOUSE_PAGE, ...over.pages },
    afterSubmit: over.afterSubmit ?? { url: DONE, page: confirmation },
    ...(over.submitButtons === undefined ? {} : { submitButtons: over.submitButtons }),
  });
  return { page, driver: createPlaywrightDriver({ page, hosts: greenhouse.hosts }) };
};

// A URL with a user name and password, built so no address-like text sits in the source.
function withCredentials(url: string): string {
  const u = new URL(url);
  u.username = "a";
  u.password = "b";
  return u.toString();
}

const FORM = "xpath=//form >> nth=1";

describe("open", () => {
  it("returns the page's form and the URL it is on", async () => {
    const { driver } = greenhouseDriver();
    expect(await driver.open(URL_GH)).toEqual({
      kind: "form",
      url: URL_GH,
      fields: FORMS.greenhouse,
    });
  });

  it.each([
    ["another host", "https://evil.example/examplecorp/jobs/4001"],
    ["plain http", "http://boards.greenhouse.io/examplecorp/jobs/4001"],
    ["a port", "https://boards.greenhouse.io:8443/examplecorp/jobs/4001"],
    ["credentials", withCredentials(URL_GH)],
  ])("refuses %s without navigating", async (_name, url) => {
    const { page, driver } = greenhouseDriver();
    await expect(driver.open(url)).rejects.toThrow("the apply URL isn't on the adapter's hosts");
    expect(page.actions).toEqual([]);
  });

  it("returns a challenge for a sign-in wall and never reads it as a form", async () => {
    const wall = () =>
      doc([
        [
          el("input", { name: "email", type: "email" }),
          el("input", { name: "pw", type: "password" }),
        ],
      ]);
    const { driver } = greenhouseDriver({ pages: { [URL_GH]: wall } });
    expect(await driver.open(URL_GH)).toEqual({ kind: "challenge", challenge: "login" });
  });

  // #794 item 6: a DataDome block page has no form; it hands off as a captcha, never form_changed.
  it("returns a captcha for a DataDome bot check, not a missing form", async () => {
    const blocked = () =>
      doc([], {
        others: [el("iframe", { src: "https://geo.captcha-delivery.com/captcha/?cid=test" })],
      });
    const { driver } = greenhouseDriver({ pages: { [URL_GH]: blocked } });
    expect(await driver.open(URL_GH)).toEqual({ kind: "challenge", challenge: "captcha" });
  });

  it("refuses a page a server redirect moved off the hosts", async () => {
    const away = "https://careers.example/jobs/4001";
    const page = fakePage({ pages: { [away]: GREENHOUSE_PAGE }, redirects: { [URL_GH]: away } });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await expect(driver.open(URL_GH)).rejects.toThrow(
      new DriverError("the page left the adapter's hosts"),
    );
    expect(page.actions.some((a) => a.action === "evaluate")).toBe(false);
  });

  it("gives every browser action the step's time limit", () => {
    const page = fakePage({ pages: {} });
    createPlaywrightDriver({ page, hosts: greenhouse.hosts, stepTimeoutMs: 12_000 });
    expect(page.defaultTimeout()).toBe(12_000);
  });

  it("reads a form mounted after load without reopening the posting", async () => {
    const shared = doc([]);
    const { driver, page } = greenhouseDriver({ pages: { [URL_GH]: () => shared } });
    page.before.set("waitForTimeout", () => {
      Object.assign(shared, GREENHOUSE_PAGE());
    });
    expect(await driver.open(URL_GH)).toMatchObject({ kind: "form", fields: FORMS.greenhouse });
    expect(page.actions.filter((a) => a.action === "goto")).toHaveLength(1);
  });

  it("returns a page with no form as proof material", async () => {
    const { driver } = greenhouseDriver({ pages: { [URL_GH]: () => doc([], { text: "Closed" }) } });
    expect(await driver.open(URL_GH)).toEqual({
      kind: "page",
      url: URL_GH,
      html: `<html><body>synthetic page at ${URL_GH}</body></html>`,
      visibleText: "Closed",
      screenshotPng: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
  });
});

describe("keeping the page on the adapter's hosts", () => {
  it("aborts a main-frame navigation off the hosts and lets the rest through", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    const handler = page.routeHandler();
    const offHost = fakeRoute("https://evil.example/phish", true);
    const onHost = fakeRoute(DONE, true);
    const script = fakeRoute("https://cdn.example/app.js", false);
    const frame = fakeRoute("https://evil.example/widget", true, { frame: "child" });
    for (const r of [offHost, onHost, script, frame]) await handler?.(r.route);
    expect([offHost.result, onHost.result, script.result, frame.result]).toEqual([
      { aborted: "blockedbyclient", fellBack: false },
      { aborted: null, fellBack: true },
      { aborted: null, fellBack: true },
      { aborted: null, fellBack: true },
    ]);
  });

  it("closes a popup the page opens", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    page.firePopup();
    await Promise.resolve();
    expect(page.popups).toEqual([{ closed: true }]);
  });

  it("checks a URL the same way the gateway does", () => {
    expect([
      onHosts(greenhouse.hosts, "https://job-boards.greenhouse.io/x/jobs/1"),
      onHosts(greenhouse.hosts, "https://boards.greenhouse.io.evil.example/x"),
      onHosts(greenhouse.hosts, "not a url"),
    ]).toEqual([true, false, false]);
  });
});

describe("fillAndSubmit", () => {
  it("fills each field, uploads the files, presses the one submit button and returns the next page", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    page.actions.length = 0;
    const after = await driver.fillAndSubmit(
      [
        { field: "first_name", value: "Ada" },
        { field: "email", value: "ada@example.com" },
        { field: "question_1001", value: "Yes" },
        { field: "question_1002", value: "Synthetic answer for a test." },
      ],
      [{ field: "resume", fileName: "ada-lovelace-resume.pdf", bytes: RESUME }],
      async () => {
        expect(page.actions.some((a) => a.action === "setInputFiles")).toBe(true);
        expect(page.actions.some((a) => a.action === "click")).toBe(false);
      },
    );
    expect(page.actions).toEqual([
      { action: "count", selector: "xpath=//form" },
      { action: "fill", selector: `${FORM} >> [name="first_name"]`, value: "Ada" },
      { action: "fill", selector: `${FORM} >> [name="email"]`, value: "ada@example.com" },
      {
        action: "selectOption",
        selector: `${FORM} >> [name="question_1001"]`,
        value: [{ label: "Yes" }],
      },
      {
        action: "fill",
        selector: `${FORM} >> [name="question_1002"]`,
        value: "Synthetic answer for a test.",
      },
      {
        action: "setInputFiles",
        selector: `${FORM} >> [name="resume"]`,
        value: [
          { name: "ada-lovelace-resume.pdf", mimeType: "application/pdf", bytes: RESUME.length },
        ],
      },
      // NS-256: the form is read again just before the submit (approved on #359).
      { action: "evaluate", value: "collectPage" },
      {
        action: "count",
        selector: `${FORM} >> button[type="submit"], input[type="submit"], button:not([type])`,
      },
      // NS-596: the words the browser shows right before the click.
      { action: "evaluate", value: "readShownWords" },
      {
        action: "click",
        selector: `${FORM} >> button[type="submit"], input[type="submit"], button:not([type])`,
      },
      // #794 item 8: the page may still be idle when its own script sends the form.
      { action: "waitForURL" },
      { action: "waitForLoadState", value: "networkidle" },
      // NS-600: the page moved, so one look whether its receipt is drawn (it is: no wait).
      { action: "evaluate", value: "collectPage" },
      {
        action: "count",
        selector: `button[type="submit"], input[type="submit"], button:not([type])`,
      },
      { action: "evaluate", value: "readShownWords" },
      { action: "evaluate", value: "collectPage" },
      { action: "content" },
      // NS-395: the words the browser shows, which the confirmation markers read.
      { action: "evaluate", value: "readShownWords" },
      { action: "screenshot" },
      // NS-596: after the press, whether any submit control is left in the page.
      {
        action: "count",
        selector: `button[type="submit"], input[type="submit"], button:not([type])`,
      },
    ]);
    expect(after).toMatchObject({ kind: "page", url: DONE });
  });

  it("keeps the words shown before the click, and that the form is gone, with the page after (NS-596)", async () => {
    const { driver } = greenhouseDriver();
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit([], []);
    const shown = after.kind === "page" ? after.shown : undefined;
    expect([
      shown?.formGone,
      typeof shown?.wordsBefore,
      shown?.wordsBefore.toLowerCase().includes("thank you for applying"),
    ]).toEqual([true, "string", false]);
  });

  it("says the form isn't gone when the page after the press shows it again (NS-596)", async () => {
    const { driver } = greenhouseDriver({
      pages: {},
      afterSubmit: { url: URL_GH, page: GREENHOUSE_PAGE },
    });
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit([], []);
    expect(after.kind === "page" ? after.shown?.formGone : "not a page").toBe(false);
  });

  // NS-600: a receipt the page's own script draws after the network went quiet.
  const ACTS = new Set([
    "evaluate",
    "count",
    "waitForTimeout",
    "waitForURL",
    "waitForLoadState",
    "content",
    "screenshot",
  ]);
  const afterClick = (actions: { action: string }[]) =>
    actions.slice(actions.findIndex((a) => a.action === "click") + 1);

  it("waits for a receipt the page draws a beat after the press, then reads it (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
      drawnLate: { waits: 3, page: confirmation },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit([], []);
    expect([
      after.kind,
      after.kind === "page" ? after.shown?.formGone : null,
      after.kind === "page" ? after.visibleText.toLowerCase().includes("thank you") : null,
      page.actions.filter((a) => a.action === "waitForTimeout").map((a) => a.value),
    ]).toEqual(["page", true, true, [250, 250, 250]]);
  });

  it("only reads and waits while it watches for the receipt (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
      drawnLate: { waits: 3, page: confirmation },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    await driver.fillAndSubmit([], []);
    expect(afterClick(page.actions).filter((a) => !ACTS.has(a.action))).toEqual([]);
  });

  it("stops watching after five seconds when no receipt is drawn, and reports the form still there (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    const after = await driver.fillAndSubmit([], []);
    const waits = page.actions.filter((a) => a.action === "waitForTimeout").map((a) => a.value);
    expect([
      waits.length,
      new Set(waits),
      after.kind === "page" ? after.shown?.formGone : null,
    ]).toEqual([20, new Set([250]), false]);
  });

  // NS-600: the watch only waits. The strict marker (NS-596) still decides on what it returns.
  const watched = async (late?: () => ReturnType<typeof confirmation>) => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
      ...(late ? { drawnLate: { waits: 2, page: late } } : {}),
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    const counted = isGreenhouseConfirmation(URL_GH, await driver.fillAndSubmit([], []));
    return { counted, waits: page.actions.filter((a) => a.action === "waitForTimeout").length };
  };

  it("lets the strict marker count a receipt drawn late (NS-600)", async () => {
    expect((await watched(confirmation)).counted).toBe(true);
  });

  it("never counts a page that dropped the form but shows no receipt, though the watch ends on it (NS-600)", async () => {
    expect(
      await watched(() => doc([], { text: "We could not process your application." })),
    ).toEqual({ counted: false, waits: 2 });
  });

  it("never counts a page whose receipt wasn't drawn within the watch (NS-600)", async () => {
    expect((await watched()).counted).toBe(false);
  });

  it("stops watching once five seconds of real time pass, however slow the page's reads are (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    // Each wait the page makes costs two seconds of the clock, as a page slowing every read would.
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    page.before.set("waitForTimeout", () => {
      now += 2_000;
    });
    try {
      await driver.fillAndSubmit([], []);
    } finally {
      clock.mockRestore();
    }
    expect(page.actions.filter((a) => a.action === "waitForTimeout")).toHaveLength(3);
  });

  it("never watches longer than the step's own limit (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts, stepTimeoutMs: 1_000 });
    await driver.open(URL_GH);
    await driver.fillAndSubmit([], []);
    expect(page.actions.filter((a) => a.action === "waitForTimeout")).toHaveLength(4);
  });

  it("takes no step once a picture stops the driver during the watch (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    page.before.set("waitForTimeout", () => {
      page.before.delete("waitForTimeout");
      void driver.screenshot?.();
    });
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow(DriverError);
    // The picture is taken as the first wait starts; nothing follows that wait.
    const first = page.actions.findIndex((a) => a.action === "waitForTimeout");
    expect([page.actions[first - 1]?.action, page.actions.slice(first + 1)]).toEqual([
      "screenshot",
      [],
    ]);
  });

  it("doesn't watch a page that is still on the form's address (NS-600)", async () => {
    const { page, driver } = greenhouseDriver({
      pages: {},
      afterSubmit: { url: URL_GH, page: GREENHOUSE_PAGE },
    });
    await driver.open(URL_GH);
    await driver.fillAndSubmit([], []);
    expect(page.actions.filter((a) => a.action === "waitForTimeout")).toEqual([]);
  });

  it("takes no step once the driver is closed during the watch (NS-600)", async () => {
    const page = fakePage({
      pages: { [URL_GH]: GREENHOUSE_PAGE },
      afterSubmit: { url: DONE, page: GREENHOUSE_PAGE },
    });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    page.before.set("waitForTimeout", () => driver.close());
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow();
    expect(page.actions.at(-1)).toEqual({ action: "close" });
  });

  it("checks a radio and a checkbox group by label in the page", async () => {
    const leverUrl = APPLY_URLS.lever;
    const page = fakePage({
      pages: { [leverUrl]: LEVER_PAGE },
      afterSubmit: { url: leverUrl, page: confirmation },
    });
    const driver = createPlaywrightDriver({ page, hosts: lever.hosts });
    await driver.open(leverUrl);
    await driver.fillAndSubmit([{ field: "cards[aaaa][field0]", value: "Yes" }], []);
    expect(page.actions.filter((a) => a.action === "evaluate").map((a) => a.value)).toEqual([
      "collectPage",
      "chooseOptions",
      // NS-256: the form is read again just before the submit (approved on #359).
      "collectPage",
      // NS-596: the words shown right before the click, then after it.
      "readShownWords",
      "collectPage",
      "readShownWords",
    ]);
  });

  it("refuses a checkbox option the page has lost since it was read", async () => {
    const ashbyUrl = APPLY_URLS.ashby;
    const shared = ASHBY_PAGE();
    const page = fakePage({ pages: { [ashbyUrl]: () => shared } });
    const driver = createPlaywrightDriver({ page, hosts: ashby.hosts });
    await driver.open(ashbyUrl);
    // The page's script drops the "Remote" checkbox after the driver read the form.
    (shared.forms[0]?.elements as unknown[] | undefined)?.splice(4, 1);
    await expect(
      driver.fillAndSubmit(
        [{ field: "5f0c1e2a-0000-4000-8000-000000000001", value: ["Remote"] }],
        [],
      ),
    ).rejects.toThrow("5f0c1e2a-0000-4000-8000-000000000001 lost an option");
    expect(page.actions.some((a) => a.action === "click")).toBe(false);
  });

  it.each([
    [
      "a field the form doesn't have",
      [{ field: "salary", value: "1" }],
      "the form has no field salary",
    ],
    [
      "a value outside a select's options",
      [{ field: "question_1001", value: "Maybe" }],
      "isn't one of its options",
    ],
    [
      "two values for a text field",
      [{ field: "first_name", value: ["A", "B"] }],
      "first_name takes one value",
    ],
    ["the hidden token", [{ field: "authenticity_token", value: "x" }], "is a hidden field"],
    ["a file as text", [{ field: "resume", value: "x" }], "is a file field"],
  ])("refuses %s before pressing anything", async (_name, fills, message) => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    await expect(driver.fillAndSubmit(fills, [])).rejects.toThrow(message);
    expect(page.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("refuses an upload to a field that isn't a file input", async () => {
    const { driver } = greenhouseDriver();
    await driver.open(URL_GH);
    await expect(
      driver.fillAndSubmit([], [{ field: "first_name", fileName: "r.pdf", bytes: RESUME }]),
    ).rejects.toThrow("the form has no file field first_name");
  });

  it.each([0, 2])("refuses to guess when the form has %i submit buttons", async (submitButtons) => {
    const { page, driver } = greenhouseDriver({ pages: {}, submitButtons });
    await driver.open(URL_GH);
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow(
      `the form has ${submitButtons} submit buttons, not one`,
    );
    expect(page.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("refuses to type anything when the page's forms changed since they were read", async () => {
    const shared = GREENHOUSE_PAGE();
    const page = fakePage({ pages: { [URL_GH]: () => shared } });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    // A widget's form appears ahead of the application form, which would shift its index.
    (shared.forms as unknown[]).unshift({ elements: [] });
    let recordedPresses = 0;
    await expect(
      driver.fillAndSubmit([{ field: "first_name", value: "Ada" }], [], async () => {
        recordedPresses++;
      }),
    ).rejects.toThrow("the page now has 3 forms, not 2");
    expect(recordedPresses).toBe(0);
    expect(page.actions.some((a) => a.action === "fill")).toBe(false);
  });

  it("checks the form again after recording the press", async () => {
    const shared = GREENHOUSE_PAGE();
    const page = fakePage({ pages: { [URL_GH]: () => shared } });
    const driver = createPlaywrightDriver({ page, hosts: greenhouse.hosts });
    await driver.open(URL_GH);
    await expect(
      driver.fillAndSubmit([], [], async () => {
        (shared.forms as unknown[]).pop();
      }),
    ).rejects.toThrow("the page now has 1 forms, not 2");
    expect(page.actions.some((a) => a.action === "click")).toBe(false);
  });

  it("still returns the page after submit when it never goes quiet", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    page.before.set("waitForLoadState", () => {
      throw Object.assign(new Error("Timeout 60000ms exceeded."), { name: "TimeoutError" });
    });
    expect(await driver.fillAndSubmit([], [])).toMatchObject({ kind: "page", url: DONE });
  });

  it("refuses to submit when no form was opened", async () => {
    const { driver } = greenhouseDriver();
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow("no form is open");
  });

  it("returns a challenge that appears after submit", async () => {
    const { driver } = greenhouseDriver({
      pages: {},
      afterSubmit: {
        url: DONE,
        page: () => doc([], { others: [el("div", { class: "h-captcha" })] }),
      },
    });
    await driver.open(URL_GH);
    expect(await driver.fillAndSubmit([], [])).toEqual({ kind: "challenge", challenge: "captcha" });
  });

  it("never reads the page after submit as a form to fill again", async () => {
    const { driver } = greenhouseDriver({
      pages: {},
      afterSubmit: { url: URL_GH, page: GREENHOUSE_PAGE },
    });
    await driver.open(URL_GH);
    expect(await driver.fillAndSubmit([], [])).toMatchObject({ kind: "page", url: URL_GH });
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow("no form is open");
  });
});

describe("close", () => {
  it("stops a submit in flight before it presses the button", async () => {
    // The page stays open after close, so only the driver's own check can stop the click.
    const page = fakePage({ pages: { [URL_GH]: GREENHOUSE_PAGE } });
    const driver = createPlaywrightDriver({
      page,
      hosts: greenhouse.hosts,
      onClose: async () => {},
    });
    await driver.open(URL_GH);
    // The gateway's time limit fires while the driver is counting submit buttons.
    page.before.set("count", async () => {
      if (page.actions.filter((a) => a.action === "count").length === 1) await driver.close();
    });
    await expect(driver.fillAndSubmit([], [])).rejects.toThrow(
      new DriverError("the driver was closed"),
    );
    expect([page.actions.some((a) => a.action === "click"), page.closed()]).toEqual([false, false]);
  });

  it("refuses every step after close, and closing twice closes once", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.close();
    await driver.close();
    await expect(driver.open(URL_GH)).rejects.toThrow(new DriverError("the driver was closed"));
    expect(page.actions).toEqual([{ action: "close" }]);
  });

  it("runs the given close instead of the page's", async () => {
    const page = fakePage({ pages: {} });
    let ended = 0;
    const driver = createPlaywrightDriver({
      page,
      hosts: greenhouse.hosts,
      onClose: async () => {
        ended++;
      },
    });
    await driver.close();
    expect([ended, page.closed()]).toEqual([1, false]);
  });

  it("refuses to start without hosts", () => {
    expect(() => createPlaywrightDriver({ page: fakePage({ pages: {} }), hosts: [] })).toThrow(
      "the driver needs the adapter's hosts",
    );
  });
});

describe("screenshot (NS-358)", () => {
  it("takes the viewport as a PNG, and nothing once the driver is closed", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    const before = await driver.screenshot?.();
    await driver.close();
    const after = await driver.screenshot?.();
    expect([
      before && [...before],
      after,
      page.actions.filter((a) => a.action === "screenshot").length,
    ]).toEqual([[0x89, 0x50, 0x4e, 0x47], null, 1]);
  });

  it("stops the driver, so a fill still running when the picture is taken never presses send", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    // The step timed out, and the gateway takes the picture while the fill is still at work.
    page.before.set("fill", async () => {
      await driver.screenshot?.();
    });
    await expect(
      driver.fillAndSubmit(
        [
          { field: "first_name", value: "Ada" },
          { field: "email", value: "ada@example.com" },
        ],
        [],
      ),
    ).rejects.toThrow("the driver was closed");
    expect(page.actions.filter((a) => a.action === "click" || a.action === "fill")).toEqual([
      { action: "fill", selector: `${FORM} >> [name="first_name"]`, value: "Ada" },
    ]);
  });

  it("answers null when the browser can't take one, never throwing", async () => {
    const { page, driver } = greenhouseDriver();
    await driver.open(URL_GH);
    page.before.set("screenshot", () => {
      throw new Error("target crashed");
    });
    expect(await driver.screenshot?.()).toBe(null);
  });
});
