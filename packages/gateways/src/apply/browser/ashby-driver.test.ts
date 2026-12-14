import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isAshbyConfirmation } from "../ashby-confirmation.js";
import type { GenericFill } from "../generic-driver.js";
import { ASHBY_LOCATION_LOCATOR } from "./ashby-collect.js";
import { ashbyChoose, ashbyValueOf } from "./ashby-fill.js";
import type { DriverPage, DriverRoute } from "./driver.js";
import { createGenericDriver, type GuardContext } from "./generic-browser.js";
import { observeAshbyPosts, waitForAshbyAttachment } from "./launch.js";
import { pageHtml } from "./test/ashby-page.js";

// The general driver on Ashby's form-less page (NS-373 slice 2b), in real Chromium. The page is a
// synthetic one built like the recordings, answered by a route for jobs.ashbyhq.com; every other
// request is aborted and the browser's proxy is a closed port, so nothing reaches the network. Its
// script stands in for Ashby's: a Yes/No press marks its button and checkbox, and the submit
// button keeps what the page held in `window.sent`, which the tests read.

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 60_000;
const HOST = "jobs.ashbyhq.com";
const URL_ = `https://${HOST}/globex/00000000-0000-4000-8000-000000000001/application`;
const CHECKS = {
  isPublicAddress: () => true,
  resolvesPublic: async () => true,
  prohibited: () => false,
};

// Ashby's stand-in script: Yes/No presses, and what the submit button sees.
const SCRIPT = `
document.querySelectorAll(".ashby-application-form-input-yesno").forEach((box) => {
  const [yes, no] = box.querySelectorAll("button");
  const tick = box.querySelector("input");
  for (const b of [yes, no]) b.addEventListener("click", () => {
    yes.setAttribute("aria-pressed", String(b === yes));
    no.setAttribute("aria-pressed", String(b === no));
    tick.checked = b === yes;
  });
});
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  const field = (n) => document.querySelector('[name="' + n + '"]');
  const heard = [...document.querySelectorAll('[name="q-heard"]')].findIndex((r) => r.checked);
  window.sent = {
    name: field("_systemfield_name").value,
    email: field("_systemfield_email").value,
    authorized: field("auth-box").checked,
    heard,
    why: field("q-why").value,
    resume: document.getElementById("_systemfield_resume").files[0]?.name ?? null,
  };
});`;
// Ashby confirming in place, as on the page Paul sent (2026-12-10): the form goes, a green
// "Success" box shows in its place, and the URL stays the application page.
const CONFIRMING = `${SCRIPT}
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  // After the submit button's own handler (above) has read the form: both go, as on Ashby.
  setTimeout(() => {
    document.querySelector(".ashby-application-form-submit-button").remove();
    const box = document.querySelector(".ashby-application-form-container");
    box.replaceWith(Object.assign(document.createElement("div"), {
      innerText: "Success\\nYour application was successfully submitted. We'll contact you if there are next steps.",
    }));
  }, 1250);
});`;
// A page whose question quotes the success words and whose press only takes the button away (as an
// error view might): never a confirmation (NS-401 slice 3, the security review's case).
const QUOTING = `${SCRIPT}
// The quoting text sits outside the form box, so it is still shown after the press: only the
// words already shown before the click stop it.
document.querySelector(".ashby-application-form-container").before(
  Object.assign(document.createElement("p"), {
    innerText: "Your application was successfully submitted.",
  }),
);
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  document.querySelector(".ashby-application-form-submit-button").remove();
  document.querySelector(".ashby-application-form-container").remove();
});`;
// A page whose Yes/No buttons undo themselves right after a press, as a misbehaving script might.
const UNDOING = `${SCRIPT}
document.querySelectorAll(".ashby-application-form-input-yesno button").forEach((b) =>
  b.addEventListener("click", () => setTimeout(() => b.setAttribute("aria-pressed", "false"), 0)),
);`;

// A page like Ashby's might be: a second press on a pressed button turns it off, and "Yes" starts
// pressed, as a saved answer would.
const TOGGLING = `
document.querySelectorAll(".ashby-application-form-input-yesno").forEach((box) => {
  const [yes, no] = box.querySelectorAll("button");
  const tick = box.querySelector("input");
  yes.setAttribute("aria-pressed", "true");
  tick.checked = true;
  for (const b of [yes, no]) b.addEventListener("click", () => {
    const on = b.getAttribute("aria-pressed") !== "true";
    yes.setAttribute("aria-pressed", String(b === yes && on));
    no.setAttribute("aria-pressed", String(b === no && on));
    tick.checked = b === yes && on;
  });
});
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  window.sent = { authorized: document.querySelector('[name="auth-box"]').checked };
});`;

// A page whose Yes/No buttons show pressed but leave the checkbox the page sends as it was.
const MISLEADING = SCRIPT.replace("tick.checked = b === yes;", "");

// Ashby's place lookup, stood in for (NS-401): typing into the location box shows a list the box
// names by aria-controls, its first row highlighted as Ashby's is; clicking a row writes its words
// into the box and closes the list. `rows` are the suggestions; the submit keeps the box's words.
const lookup = (rows: string[], after = "", on = "click") => `
const box = document.querySelector('[data-field-path="_systemfield_location"] input');
box.addEventListener("input", () => {
  document.getElementById("loc-list")?.remove();
  setTimeout(() => {
    const list = document.createElement("div");
    list.id = "loc-list";
    list.setAttribute("role", "listbox");
    ${JSON.stringify(rows)}.forEach((words, i) => {
      const row = document.createElement("div");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === 0));
      row.className = "ashby-application-form-input-autocomplete-popup-result";
      row.textContent = words;
      row.addEventListener("${on}", () => {
        box.value = words;
        list.remove();
        ${after}
      });
      list.append(row);
    });
    document.body.append(list);
    box.setAttribute("aria-controls", "loc-list");
  }, 0);
});
box.addEventListener("keydown", (e) => { if (e.key === "Enter") window.entered = true; });
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  window.sent = { location: box.value, entered: window.entered === true };
});`;
const PLACE = "Springfield, Ohio, United States";
const placeFill: GenericFill = {
  locator: ASHBY_LOCATION_LOCATOR,
  kind: "combobox",
  value: PLACE,
  optionIndex: null,
};

let browser: Browser;
let context: BrowserContext;
let tab: Page;
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the Ashby driver: install it first");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
}, TIMEOUT_MS);
afterAll(async () => {
  await browser?.close();
});
afterEach(async () => {
  await context?.close();
});

const FIXTURE_SUBMIT_PATH = "/api/non-user-graphql?op=ApiSubmitMultipleFormsAction";
const FIXTURE_UPLOAD_SETUP_PATH = "/api/non-user-graphql?op=ApiCreateFileUploadHandle";
const FIXTURE_ATTACHMENT_PATH = "/api/non-user-graphql?op=ApiSetFormValueToFile";

// A driver on a fresh context serving the synthetic posting and optional submit response.
async function driverOn(script: string, fixtureStatus?: number, attachmentStatus?: number) {
  context = await browser.newContext();
  // Registered first, so the driver's guard falls back to it after its own checks.
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (
      attachmentStatus !== undefined &&
      request.method() === "POST" &&
      request.url() === new URL(FIXTURE_UPLOAD_SETUP_PATH, URL_).href
    ) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { createFileUploadHandle: { id: "handle-1" } } }),
      });
    }
    if (
      attachmentStatus !== undefined &&
      request.method() === "POST" &&
      request.url() === new URL(FIXTURE_ATTACHMENT_PATH, URL_).href
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
      return route.fulfill({
        status: attachmentStatus,
        contentType: "application/json",
        body: "{}",
      });
    }
    if (
      request.url() === new URL(FIXTURE_SUBMIT_PATH, URL_).href &&
      request.method() === "POST" &&
      fixtureStatus !== undefined
    ) {
      const body = JSON.stringify({ errors: [{ message: "Synthetic form rejection" }] });
      return route.fulfill({
        status: fixtureStatus,
        contentType: "application/json",
        body,
        headers: { "content-length": String(Buffer.byteLength(body)) },
      });
    }
    return request.url() === URL_ && request.method() === "GET"
      ? route.fulfill({
          status: 200,
          contentType: "text/html",
          body: pageHtml(undefined, { script }),
        })
      : route.abort();
  });
  tab = await context.newPage();
  return createGenericDriver({
    page: tab as unknown as DriverPage,
    context: context as unknown as GuardContext & {
      route(url: string, handler: (route: DriverRoute) => Promise<void>): Promise<unknown>;
    },
    host: HOST,
    checks: CHECKS,
    stepTimeoutMs: 15_000,
    onClose: async () => {},
    ...(fixtureStatus !== undefined && { observeAshbyPosts: () => observeAshbyPosts(tab) }),
    ...(attachmentStatus !== undefined && {
      waitForAshbyAttachment: (timeout) => waitForAshbyAttachment(tab, timeout),
    }),
  });
}

const FILLS: GenericFill[] = [
  { locator: "_systemfield_name", kind: "text", value: "Ada Example", optionIndex: null },
  { locator: "_systemfield_email", kind: "text", value: "ada@example.com", optionIndex: null },
  { locator: "auth-box", kind: "radio_group", value: "Yes", optionIndex: 0 },
  { locator: "q-heard", kind: "radio_group", value: "A job board", optionIndex: 1 },
  { locator: "q-why", kind: "textarea", value: "I like the work.", optionIndex: null },
];
const RESUME = [
  {
    locator: "_systemfield_resume",
    fileName: "ada-example-resume.pdf",
    bytes: new Uint8Array([37, 80, 68, 70]),
  },
];
// What the submit button kept, read in the page (null when it was never pressed).
const sent = () => tab.evaluate("window.sent ?? null");

describe.runIf(RUNS)("the general driver on Ashby's application page", () => {
  it.each([200, 422])(
    "gates the submit click on completion of a delayed Ashby attachment (%i)",
    async (status) => {
      const driver = await driverOn(
        `${SCRIPT}
      document.querySelector('input[type="file"][id]').addEventListener('change', () => {
        fetch(${JSON.stringify(FIXTURE_ATTACHMENT_PATH)}, { method: 'POST' }).then(() => {
          window.fixtureAttachmentFinished = true;
        });
      });`,
        undefined,
        status,
      );
      await driver.open(URL_);
      const beforeClick = vi.fn(async () => {
        expect(await tab.evaluate("window.fixtureAttachmentFinished")).toBe(true);
      });
      const result = driver.fillAndSubmit(FILLS, RESUME, beforeClick);
      if (status === 200) {
        await expect(result).resolves.toMatchObject({ kind: "page" });
        expect(beforeClick).toHaveBeenCalledTimes(1);
      } else {
        await expect(result).rejects.toThrow("Ashby did not confirm the file attachment");
        expect(beforeClick).not.toHaveBeenCalled();
        expect(await sent()).toBeNull();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "completes submit when Ashby re-renders the resume dropzone with Replace and Remove buttons after attachment",
    async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const driver = await driverOn(
          `${SCRIPT}
        document.querySelector('input[type="file"][id]').addEventListener('change', async () => {
          await fetch(${JSON.stringify(FIXTURE_UPLOAD_SETUP_PATH)}, { method: 'POST' });
          await fetch(${JSON.stringify(FIXTURE_ATTACHMENT_PATH)}, { method: 'POST' });
          const entry = document.querySelector('[data-field-path="_systemfield_resume"]');
          const remove = document.createElement('button');
          remove.textContent = 'Remove';
          entry.insertBefore(remove, entry.querySelector('input[type="file"]'));
          entry.querySelector('button.ashby-application-form-input-file-dropzone-upload').textContent = 'Replace';
          window.fixtureAttachmentFinished = true;
        });`,
          undefined,
          200,
        );
        await driver.open(URL_);
        const beforeClick = vi.fn(async () => {
          expect(await tab.evaluate("window.fixtureAttachmentFinished")).toBe(true);
        });
        await expect(driver.fillAndSubmit(FILLS, RESUME, beforeClick)).resolves.toMatchObject({
          kind: "page",
        });
        expect(beforeClick).toHaveBeenCalledTimes(1);
        expect(await sent()).toMatchObject({ resume: "ada-example-resume.pdf" });
        expect(log).toHaveBeenCalledWith(
          JSON.stringify({
            msg: "Ashby file attachment",
            setupSeen: true,
            setupStatus: 200,
            result: "body_unclassified",
            status: 200,
          }),
        );
      } finally {
        log.mockRestore();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "logs safe fixed stage and detail codes when a pre-click form recheck or readback fails",
    async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const driver = await driverOn(
          `${SCRIPT}
        document.querySelector('input[type="file"][id]').addEventListener('change', async () => {
          await fetch(${JSON.stringify(FIXTURE_ATTACHMENT_PATH)}, { method: 'POST' });
          const entry = document.querySelector('[data-field-path="_systemfield_resume"]');
          const extra = document.createElement('input');
          extra.type = 'text';
          extra.name = 'injected-after-upload';
          entry.append(extra);
        });`,
          undefined,
          200,
        );
        await driver.open(URL_);
        const beforeClick = vi.fn(async () => {});
        await expect(driver.fillAndSubmit(FILLS, RESUME, beforeClick)).rejects.toThrow(
          "the form changed since it was opened",
        );
        expect(beforeClick).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(
          JSON.stringify({
            msg: "Generic pre-click stop",
            hostKind: "ashby",
            stage: "recheck_form",
            detail: "unreachable_field",
            errorClass: "DriverError",
          }),
        );
      } finally {
        log.mockRestore();
      }
    },
    TIMEOUT_MS,
  );

  it.each([200, 422])(
    "records a local POST returning %i without treating it as proof",
    async (status) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const driver = await driverOn(
          `${SCRIPT}
        document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
          fetch(${JSON.stringify(FIXTURE_SUBMIT_PATH)}, { method: "POST" });
        });`,
          status,
        );
        await driver.open(URL_);
        const after = await driver.fillAndSubmit(FILLS, RESUME);
        expect(log).toHaveBeenCalledExactlyOnceWith(
          JSON.stringify({
            msg: "Ashby post-click network",
            requests: 1,
            responses: 1,
            failures: 0,
            statuses: [status],
            submitRequests: 1,
            submitStatuses: [status],
            submitResults: ["graphql_error"],
            operations: { application_submit: 1 },
          }),
        );
        expect(isAshbyConfirmation(URL_, after)).toBe(false);
      } finally {
        log.mockRestore();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "reads the application when Ashby renders it after the document loads",
    async () => {
      const driver = await driverOn(`
        const application = document.querySelector(".ashby-application-form-container");
        const loading = document.createElement("div");
        loading.textContent = "Fetching application form";
        application.replaceWith(loading);
        window.addEventListener("load", () => {
          setTimeout(() => loading.replaceWith(application), 750);
        });
      `);
      expect(await driver.open(URL_)).toMatchObject({ kind: "form", url: URL_ });
    },
    TIMEOUT_MS,
  );

  it(
    "refuses a form on a different Ashby posting after navigation",
    async () => {
      const driver = await driverOn(`
        history.replaceState(null, "", "/other/00000000-0000-4000-8000-000000000002/application");
      `);
      expect(await driver.open(URL_)).toMatchObject({ kind: "page" });
    },
    TIMEOUT_MS,
  );

  it(
    "takes no confirmation from success words the page showed before the click",
    async () => {
      const driver = await driverOn(QUOTING);
      await driver.open(URL_);
      const after = await driver.fillAndSubmit(FILLS, RESUME);
      const shown = after.kind === "page" ? after.shown : undefined;
      expect([
        shown?.formGone,
        shown?.visibleText.includes("Your application was successfully submitted."),
        shown?.wordsBefore.includes("Your application was successfully submitted."),
        isAshbyConfirmation(URL_, after),
      ]).toEqual([true, true, true, false]);
    },
    TIMEOUT_MS,
  );

  it(
    "brings a visibly rejected field into the diagnostic screenshot without confirming submission",
    async () => {
      const driver = await driverOn(`${SCRIPT}
        const email = document.querySelector('input[name="_systemfield_email"]');
        document.querySelector(".ashby-application-form-submit-button").style.marginTop = "2000px";
        document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
          email.setAttribute("aria-invalid", "true");
        });`);
      await driver.open(URL_);
      const after = await driver.fillAndSubmit(FILLS, RESUME);
      const bounds = await tab.locator('input[name="_systemfield_email"]').boundingBox();
      expect(bounds?.y).toBeGreaterThanOrEqual(0);
      expect(bounds?.y).toBeLessThan(tab.viewportSize()?.height ?? 0);
      expect(isAshbyConfirmation(URL_, after)).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "reports Ashby's in-place confirmation: the success words shown and the submit button gone",
    async () => {
      const driver = await driverOn(CONFIRMING);
      await driver.open(URL_);
      const after = await driver.fillAndSubmit(FILLS, RESUME);
      const shown = after.kind === "page" ? after.shown : undefined;
      expect([
        after.kind === "page" ? after.url : null,
        shown?.formGone,
        shown?.visibleText.includes("Your application was successfully submitted."),
        isAshbyConfirmation(URL_, after),
      ]).toEqual([URL_, true, true, true]);
    },
    TIMEOUT_MS,
  );

  it(
    "fills the approved answers, presses Ashby's one submit button and reports the page after",
    async () => {
      const driver = await driverOn(SCRIPT);
      await driver.open(URL_);
      const after = await driver.fillAndSubmit(FILLS, RESUME);
      expect([
        after.kind,
        after.kind === "page" ? [after.url, after.shown?.formGone] : null,
        await sent(),
      ]).toEqual([
        "page",
        // The stand-in leaves its form in place: no confirmation (NS-401 slice 3).
        [URL_, false],
        {
          name: "Ada Example",
          email: "ada@example.com",
          authorized: true,
          heard: 1,
          why: "I like the work.",
          resume: "ada-example-resume.pdf",
        },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when a Yes or No answer doesn't stay pressed",
    async () => {
      const driver = await driverOn(UNDOING);
      await driver.open(URL_);
      const error = await driver.fillAndSubmit(FILLS, RESUME).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["auth-box doesn't hold its approved value", null]);
    },
    TIMEOUT_MS,
  );

  it(
    "types the approved place and clicks the one suggestion with its words, not the highlighted one",
    async () => {
      const driver = await driverOn(lookup(["Springfield, Illinois, United States", PLACE]));
      await driver.open(URL_);
      await driver.fillAndSubmit([placeFill], []);
      expect(await sent()).toEqual({ location: PLACE, entered: false });
    },
    TIMEOUT_MS,
  );

  it(
    "presses a suggestion like a person's pointer, so a site choosing on mousedown takes it",
    async () => {
      const driver = await driverOn(lookup([PLACE], "", "mousedown"));
      await driver.open(URL_);
      await driver.fillAndSubmit([placeFill], []);
      expect(await sent()).toEqual({ location: PLACE, entered: false });
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when the press on the suggestion doesn't take, though the typed words match",
    async () => {
      const driver = await driverOn(lookup([PLACE], "", "dblclick"));
      await driver.open(URL_);
      const error = await driver.fillAndSubmit([placeFill], []).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} didn't take the picked place`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "takes a suggestion that differs from the place only in spacing and case",
    async () => {
      const driver = await driverOn(lookup(["springfield,  OHIO, united states"]));
      await driver.open(URL_);
      await driver.fillAndSubmit([placeFill], []);
      expect(await sent()).toEqual({
        location: "springfield,  OHIO, united states",
        entered: false,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when no suggestion has the place's words, even one containing them",
    async () => {
      const driver = await driverOn(lookup([`${PLACE} of America`, "Springfield, Ohio"]));
      await driver.open(URL_);
      const beforeClick = vi.fn(async () => {});
      const error = await driver
        .fillAndSubmit([placeFill], [], beforeClick)
        .catch((e: Error) => e.message);
      expect(beforeClick).not.toHaveBeenCalled();
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} offered no single match (none)`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when two suggestions have the place's words",
    async () => {
      const driver = await driverOn(lookup([PLACE, PLACE]));
      await driver.open(URL_);
      const error = await driver.fillAndSubmit([placeFill], []).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} offered no single match (several)`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when the box doesn't keep the picked place",
    async () => {
      const driver = await driverOn(lookup([PLACE], 'box.value = "";'));
      await driver.open(URL_);
      const error = await driver.fillAndSubmit([placeFill], []).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} didn't take the picked place`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "never picks a suggestion by place, so a location answer with an option presses nothing",
    async () => {
      const driver = await driverOn(lookup([PLACE]));
      await driver.open(URL_);
      const error = await driver
        .fillAndSubmit([{ ...placeFill, optionIndex: 0 }], [])
        .catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([`${ASHBY_LOCATION_LOCATOR} has no such option`, null]);
    },
    TIMEOUT_MS,
  );

  it(
    "never answers the voluntary survey, which isn't on the approved page",
    async () => {
      const driver = await driverOn(SCRIPT);
      await driver.open(URL_);
      const survey: GenericFill = {
        locator: "survey-q",
        kind: "radio_group",
        value: "Option A",
        optionIndex: 0,
      };
      const error = await driver.fillAndSubmit([survey], []).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["the form has no radio_group survey-q", null]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when a pressed Yes or No button disagrees with the checkbox the page sends",
    async () => {
      const yes: GenericFill = {
        locator: "auth-box",
        kind: "radio_group",
        value: "Yes",
        optionIndex: 0,
      };
      const driver = await driverOn(MISLEADING);
      await driver.open(URL_);
      const error = await driver.fillAndSubmit([yes], RESUME).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["auth-box doesn't hold its approved value", null]);
    },
    TIMEOUT_MS,
  );

  it(
    "never clicks a Yes or No button when the box around the checkbox reaches past the application",
    async () => {
      await driverOn(SCRIPT);
      await tab.goto(URL_);
      // A script draws the Yes/No class around the whole page, and the question's own box loses it.
      await tab.evaluate(`
        for (const box of document.querySelectorAll(".ashby-application-form-input-yesno")) {
          box.classList.remove("ashby-application-form-input-yesno");
        }
        document.body.classList.add("ashby-application-form-input-yesno");
      `);
      const clicked = await tab.evaluate(
        `(${ashbyChoose.toString()})({ locator: "auth-box", index: 0, expected: 2 })`,
      );
      const pressed = await tab.evaluate(
        `document.querySelectorAll('[aria-pressed="true"]').length`,
      );
      expect([clicked, pressed]).toEqual([-1, 0]);
    },
    TIMEOUT_MS,
  );

  it(
    "never presses off a Yes or No answer that is already pressed",
    async () => {
      const yes: GenericFill = {
        locator: "auth-box",
        kind: "radio_group",
        value: "Yes",
        optionIndex: 0,
      };
      const driver = await driverOn(TOGGLING);
      await driver.open(URL_);
      await driver.fillAndSubmit([yes], RESUME);
      expect(await sent()).toEqual({ authorized: true });
    },
    TIMEOUT_MS,
  );

  it(
    "reads nothing and ticks nothing for a locator in the voluntary survey",
    async () => {
      await driverOn(SCRIPT);
      await tab.goto(URL_);
      const value = await tab.evaluate(`(${ashbyValueOf.toString()})({ locator: "survey-q" })`);
      const chose = await tab.evaluate(
        `(${ashbyChoose.toString()})({ locator: "survey-q", index: 0, expected: 2 })`,
      );
      const ticked = await tab.evaluate(
        `document.querySelectorAll('[name="survey-q"]:checked').length`,
      );
      expect([value, chose, ticked]).toEqual([{ count: -1, text: null, chosen: [] }, -1, 0]);
    },
    TIMEOUT_MS,
  );

  it(
    "ignores a pre-mounted hidden reCAPTCHA bframe on open and reports captcha when it pops up after submit",
    async () => {
      const recaptchaScript = `
        const box = document.createElement("div");
        box.id = "recaptcha-challenge-box";
        box.style.cssText = "position:fixed; top:-10000px; left:0; visibility:hidden; opacity:0; width:400px; height:580px;";
        const frame = document.createElement("iframe");
        frame.src = "https://www.google.com/recaptcha/api2/bframe?hl=en&k=test";
        frame.style.cssText = "width:400px; height:580px;";
        box.appendChild(frame);
        document.body.appendChild(box);
        document.querySelector(".ashby-application-form-submit-button").addEventListener("click", (e) => {
          e.preventDefault();
          box.style.top = "40px";
          box.style.visibility = "visible";
          box.style.opacity = "1";
        });
      `;
      const driver = await driverOn(`${SCRIPT}\n${recaptchaScript}`);
      const opened = await driver.open(URL_);
      expect(opened.kind).toBe("form");
      const yes: GenericFill = {
        locator: "auth-box",
        kind: "radio_group",
        value: "Yes",
        optionIndex: 0,
      };
      const after = await driver.fillAndSubmit([yes], RESUME);
      expect(after).toEqual({ kind: "challenge", challenge: "captcha" });
    },
    TIMEOUT_MS,
  );
});
