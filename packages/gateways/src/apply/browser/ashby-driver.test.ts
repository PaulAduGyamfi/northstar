import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { listVerifications, verificationAction } from "../../verification.js";
import { isAshbyConfirmation } from "../ashby-confirmation.js";
import type { GenericFill } from "../generic-driver.js";
import { ASHBY_LOCATION_LOCATOR } from "./ashby-collect.js";
import { ashbyChoose, ashbyValueOf } from "./ashby-fill.js";
import type { DriverPage, DriverRoute } from "./driver.js";
import { createGenericDriver, type GuardContext } from "./generic-browser.js";
import {
  announceLive,
  liveVerification,
  observeAshbyPosts,
  waitForAshbyAttachment,
} from "./launch.js";
import { education, pageHtml, pathCheckboxes, pathRadios, QUESTIONS } from "./test/ashby-page.js";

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
// This file offers its checks under its own name each time it is loaded (NS-482), so another
// process or a socket left by an earlier pass never shares the directory a test lists.
const CANDIDATE = `synthetic-browser-test-${randomUUID()}`;
const HOST = "jobs.ashbyhq.com" as const;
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
// The checks each driver told its binding were offered (NS-602 item 1), reset per driver.
let announced: string[] = [];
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
async function driverOn(
  script: string,
  fixtureStatus?: number,
  attachmentStatus?: number,
  verificationMs?: number,
  // The driver's step limit; null gives the driver's own default (NS-462's real wait).
  stepTimeoutMs: number | null = 15_000,
  questions: string[] = QUESTIONS,
) {
  context = await browser.newContext();
  // Registered first, so the driver's guard falls back to it after its own checks.
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (verificationMs && request.url() === "https://www.google.com/recaptcha/api2/bframe") {
      return route.fulfill({
        contentType: "text/html",
        body: '<body style="height:100vh;background:white;margin:0" onclick="parent.postMessage(123, &quot;*&quot;)">Synthetic challenge</body>',
      });
    }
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
          body: pageHtml(questions, { script }),
        })
      : route.abort();
  });
  tab = await context.newPage();
  announced = [];
  return createGenericDriver({
    page: tab as unknown as DriverPage,
    context: context as unknown as GuardContext & {
      route(url: string, handler: (route: DriverRoute) => Promise<void>): Promise<unknown>;
    },
    ...(verificationMs && {
      verifyChallenge: liveVerification(
        tab,
        {
          candidateId: CANDIDATE,
          applicationId: "00000000-0000-4000-8000-000000000001",
          onLive: (check) => {
            announced.push(check);
          },
        },
        HOST,
        verificationMs,
      ),
    }),
    host: HOST,
    checks: CHECKS,
    ...(stepTimeoutMs !== null && { stepTimeoutMs }),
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
    "waits for the application when Ashby shows a loading screen for over five seconds",
    async () => {
      const driver = await driverOn(`
        const application = document.querySelector(".ashby-application-form-container");
        const loading = document.createElement("div");
        loading.textContent = "Fetching application form";
        application.replaceWith(loading);
        window.addEventListener("load", () => {
          setTimeout(() => loading.replaceWith(application), 5500);
        });
      `);
      expect(await driver.open(URL_)).toMatchObject({ kind: "form", url: URL_ });
    },
    TIMEOUT_MS,
  );

  it(
    "keeps waiting past twenty seconds for a form Ashby renders late (NS-462)",
    async () => {
      const driver = await driverOn(
        `
        const application = document.querySelector(".ashby-application-form-container");
        const loading = document.createElement("div");
        loading.textContent = "Fetching application form";
        application.replaceWith(loading);
        window.addEventListener("load", () => {
          setTimeout(() => loading.replaceWith(application), 25_000);
        });
      `,
        undefined,
        undefined,
        undefined,
        null,
      );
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
    "presses nothing when an education block left alone gains a value before the click (NS-462)",
    async () => {
      const driver = await driverOn(`${SCRIPT}
        document.querySelector(".ashby-application-form-section-container")
          .insertAdjacentHTML("beforeend", ${JSON.stringify(education())});
        document.querySelector("[name='_systemfield_name']").addEventListener("input", () => {
          document.getElementById("edu-degree").value = "BSc";
        });`);
      expect((await driver.open(URL_)).kind).toBe("form");
      const error = await driver.fillAndSubmit(FILLS, RESUME).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["the form changed since it was opened", null]);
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
    "takes the one suggestion writing a place saved with its state's code the way Ashby does (NS-599)",
    async () => {
      const driver = await driverOn(lookup(["Springfield, Illinois, United States", PLACE]));
      await driver.open(URL_);
      await driver.fillAndSubmit([{ ...placeFill, value: "Springfield, OH" }], []);
      expect(await sent()).toEqual({ location: PLACE, entered: false });
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing for a place saved with its state's code when only another state is offered (NS-599)",
    async () => {
      const driver = await driverOn(lookup(["Springfield, Illinois, United States"]));
      await driver.open(URL_);
      const error = await driver
        .fillAndSubmit([{ ...placeFill, value: "Springfield, OH" }], [])
        .catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} offered no single match (none)`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing for a place saved as City, CA when California and Canada are both offered (NS-599)",
    async () => {
      const driver = await driverOn(
        lookup(["Richmond, California, United States", "Richmond, British Columbia, Canada"]),
      );
      await driver.open(URL_);
      const error = await driver
        .fillAndSubmit([{ ...placeFill, value: "Richmond, CA" }], [])
        .catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual([
        `${ASHBY_LOCATION_LOCATOR} offered no single match (none)`,
        null,
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "reads a list that is still filling in again, and picks the place once it shows (NS-599)",
    async () => {
      // Ashby's lookup answers first with another place, then with the full list.
      const later = lookup(["Springfield, Illinois, United States"]).replace(
        'box.setAttribute("aria-controls", "loc-list");',
        `box.setAttribute("aria-controls", "loc-list");
    setTimeout(() => {
      const row = list.firstElementChild;
      row.textContent = ${JSON.stringify(PLACE)};
      row.replaceWith(row.cloneNode(true));
      list.firstElementChild.addEventListener("click", () => {
        box.value = ${JSON.stringify(PLACE)};
        list.remove();
      });
    }, 600);`,
      );
      expect(later).not.toBe(lookup(["Springfield, Illinois, United States"]));
      const driver = await driverOn(later);
      await driver.open(URL_);
      await driver.fillAndSubmit([placeFill], []);
      expect(await sent()).toEqual({ location: PLACE, entered: false });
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

  // NS-532: questions found by their field path, filled and checked through the whole driver.
  const OPTIONS = ["Low", "High"];
  const withQuestion = (question: string, script = SCRIPT) =>
    driverOn(script, undefined, undefined, undefined, 15_000, [...QUESTIONS, question]);
  const TICKED = `${SCRIPT}
document.querySelector('[data-field-path="q-rate"] input').checked = true;`;
  const optional = pathRadios("q-rate", "Rate us", OPTIONS, { required: false });

  it(
    "chooses the approved option of a radio question found by its path, then presses",
    async () => {
      const driver = await withQuestion(
        pathRadios("q-rate", "Rate us", OPTIONS),
        `${SCRIPT}
document.querySelector(".ashby-application-form-submit-button").addEventListener("click", () => {
  window.sent.rate = [...document.querySelectorAll('[data-field-path="q-rate"] input')]
    .map((r) => r.checked);
});`,
      );
      await driver.open(URL_);
      const rate: GenericFill = {
        locator: "path:q-rate",
        kind: "radio_group",
        value: "High",
        optionIndex: 1,
      };
      await driver.fillAndSubmit([...FILLS, rate], RESUME);
      expect(await sent()).toMatchObject({ rate: [false, true] });
    },
    TIMEOUT_MS,
  );

  it.each([
    ["radio", optional],
    ["checkbox", pathCheckboxes("q-rate", "Rate us", OPTIONS)],
  ])(
    "presses nothing when the page itself ticked a %s question the fill doesn't answer",
    async (_kind, question) => {
      const driver = await withQuestion(question, TICKED);
      await driver.open(URL_);
      const error = await driver.fillAndSubmit(FILLS, RESUME).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["path:q-rate holds a choice nobody approved", null]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses nothing when a question found by its path can't be read back as blank",
    async () => {
      // A second, empty group inside the question's own: the reader skips it, the read-back can't
      // tell which of the two holds the options.
      const nested = optional.replace(
        "</fieldset>",
        '<fieldset class="ashby-application-form-input-radio-group"></fieldset></fieldset>',
      );
      const driver = await withQuestion(nested, TICKED);
      await driver.open(URL_);
      const error = await driver.fillAndSubmit(FILLS, RESUME).catch((e: Error) => e.message);
      expect([error, await sent()]).toEqual(["path:q-rate can't be read back", null]);
    },
    TIMEOUT_MS,
  );

  it(
    "presses when an optional question found by its path is left blank",
    async () => {
      const driver = await withQuestion(optional);
      await driver.open(URL_);
      await driver.fillAndSubmit(FILLS, RESUME);
      expect(await sent()).toMatchObject({ name: "Ada Example" });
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

  const challenge = `${SCRIPT}
 window.presses=0;
 document.querySelector(".ashby-application-form-submit-button").addEventListener("click",()=>{
 window.presses++;
 const f=document.createElement("iframe");
 f.style.cssText="position:fixed;top:10px;left:10px;border:0;width:300px;height:300px;z-index:10000";
 f.src="https://www.google.com/recaptcha/api2/bframe";
 document.body.append(f);
 });
 window.onmessage=e=>{
 if(e.data===123)document.body.innerText="Your application was successfully submitted.";
 };`;
  it(
    "relays a session-bound user click to the challenge and waits for the original receipt",
    async () => {
      const driver = await driverOn(challenge, undefined, undefined, 15000);
      await driver.open(URL_);
      const pending = driver.fillAndSubmit(FILLS, RESUME);
      const candidate = CANDIDATE;
      const [entry] = await vi.waitFor(
        async () => {
          const list = await listVerifications(candidate);
          expect(list).toHaveLength(1);
          return list;
        },
        { timeout: 10000, interval: 100 },
      );
      if (!entry) throw Error("missing challenge");
      expect(await listVerifications(`${candidate}-other`)).toEqual([]);
      // A temporary overlay transition interrupts captures but keeps this offer open.
      await tab.evaluate(`(() => {
        const frame = document.querySelector('iframe');
        frame.style.opacity = '0.9';
        setTimeout(() => { frame.style.opacity = '1'; }, 650);
      })()`);
      expect(
        await verificationAction(candidate, entry.id, "session", { action: "view" }),
      ).toBeNull();
      await vi.waitFor(
        async () => {
          expect(
            await verificationAction(candidate, entry.id, "session", { action: "view" }),
          ).toMatchObject({ ticket: expect.any(String) });
        },
        { timeout: 2500, interval: 100 },
      );
      const view = await verificationAction(candidate, entry.id, "session", { action: "view" });
      expect(view).toMatchObject({
        image: expect.stringMatching(/^\/9j/),
        ticket: expect.any(String),
      });
      const click = {
        action: "click" as const,
        ticket: (view as { ticket: string }).ticket,
        x: 0.4,
        y: 0.5,
      };
      expect(await verificationAction(candidate, entry.id, "other", click)).toBeNull();
      const puzzle = tab.frames().find((frame) => frame.url().endsWith("/bframe"));
      if (!puzzle) throw Error("missing frame");
      await puzzle.evaluate('document.body.style.background="blue"');
      expect(await verificationAction(candidate, entry.id, "session", click)).toEqual({
        clicked: false,
      });
      const refreshed = await verificationAction(candidate, entry.id, "session", {
        action: "view",
      });
      click.ticket = (refreshed as { ticket: string }).ticket;
      expect(await verificationAction(candidate, entry.id, "session", click)).toEqual({
        clicked: true,
      });
      expect(await verificationAction(candidate, entry.id, "session", click)).toBeNull();
      const after = await pending;
      expect(isAshbyConfirmation(URL_, after)).toBe(true);
      expect(await tab.evaluate("window.presses")).toBe(1);
      expect(await listVerifications(candidate)).toEqual([]);
    },
    TIMEOUT_MS,
  );
  // NS-543: on a loaded runner the page removed the puzzle's frame in answer to the click while
  // Playwright was still finishing its own check inside it, and that check timed out. These two
  // tests make that timing certain: the puzzle frame's click runs for real, or not at all, and then
  // fails the way Playwright did on CI.
  async function offerWithFailingClick(clickFirst: boolean, verificationMs: number) {
    const driver = await driverOn(challenge, undefined, undefined, verificationMs);
    await driver.open(URL_);
    const pending = driver.fillAndSubmit(FILLS, RESUME);
    const [entry] = await vi.waitFor(
      async () => {
        const list = await listVerifications(CANDIDATE);
        expect(list).toHaveLength(1);
        return list;
      },
      { timeout: 10000, interval: 100 },
    );
    if (!entry) throw Error("missing challenge");
    const puzzle = tab.frames().find((frame) => frame.url().endsWith("/bframe"));
    if (!puzzle) throw Error("missing frame");
    // The driver holds this same frame object, so its click goes through this wrapper.
    const realLocator = puzzle.locator.bind(puzzle);
    puzzle.locator = ((selector: string) => {
      const real = realLocator(selector);
      return Object.assign(Object.create(real), {
        click: async (options: Parameters<typeof real.click>[0]) => {
          if (clickFirst) {
            await real.click(options);
            await vi.waitFor(() => expect(puzzle.isDetached()).toBe(true), { timeout: 5000 });
          }
          throw new Error("locator.click: Timeout 1200ms exceeded.");
        },
      });
    }) as typeof puzzle.locator;
    const view = await vi.waitFor(
      async () => {
        const read = await verificationAction(CANDIDATE, entry.id, "session", { action: "view" });
        expect(read).toMatchObject({ ticket: expect.any(String) });
        return read as { ticket: string };
      },
      { timeout: 2500, interval: 100 },
    );
    const click = await verificationAction(CANDIDATE, entry.id, "session", {
      action: "click",
      ticket: view.ticket,
      x: 0.4,
      y: 0.5,
    });
    return { click, after: await pending };
  }

  it(
    "says a click was delivered when its answer removes the challenge before the browser finishes it",
    async () => {
      const { click, after } = await offerWithFailingClick(true, 15000);
      expect(click).toEqual({ clicked: true });
      expect(isAshbyConfirmation(URL_, after)).toBe(true);
      expect(await tab.evaluate("window.presses")).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "never says a click was delivered when it fails with the challenge still there, and never presses again",
    async () => {
      const { click, after } = await offerWithFailingClick(false, 6000);
      expect(click).toBeNull();
      expect(after).toEqual({ kind: "challenge", challenge: "captcha" });
      expect(await tab.evaluate("window.presses")).toBe(1);
    },
    TIMEOUT_MS,
  );
  it(
    "waits for a slow post-verification receipt and the form to disappear after the words arrive",
    async () => {
      const driver = await driverOn(
        `${challenge}
        window.onmessage = e => {
          if (e.data !== 123) return;
          document.querySelector("iframe").remove();
          // Two separate SPA renders, both later than the former five-second cutoff.
          setTimeout(() => {
            const receipt = document.createElement("div");
            receipt.innerText = "Your application was successfully submitted. Private text";
            document.body.append(receipt);
          }, 6500);
          setTimeout(() => {
            document.querySelector(".ashby-application-form-submit-button").remove();
            document.querySelector(".ashby-application-form-container").remove();
          }, 7500);
        };`,
        undefined,
        undefined,
        15000,
      );
      await driver.open(URL_);
      const pending = driver.fillAndSubmit(FILLS, RESUME);
      const candidate = CANDIDATE;
      const entry = await vi.waitFor(
        async () => {
          const [item] = await listVerifications(candidate);
          if (!item) throw Error("waiting for the synthetic challenge");
          return item;
        },
        { timeout: 10000, interval: 100 },
      );
      // The person sees the challenge once it has painted (NS-482): wait for its document to load
      // and for a view, as the relay test above does, before the one click.
      const puzzle = tab.frames().find((frame) => frame.url().endsWith("/bframe"));
      if (!puzzle) throw Error("missing frame");
      await puzzle.waitForLoadState("load");
      const ticket = await vi.waitFor(
        async () => {
          const view = await verificationAction(candidate, entry.id, "session", {
            action: "view",
          });
          if (
            typeof view !== "object" ||
            !view ||
            !("ticket" in view) ||
            typeof view.ticket !== "string"
          )
            throw Error("waiting for a view of the challenge");
          return view.ticket;
        },
        { timeout: 5000, interval: 100 },
      );
      expect(
        await verificationAction(candidate, entry.id, "session", {
          action: "click",
          ticket,
          x: 0.5,
          y: 0.5,
        }),
      ).toEqual({ clicked: true });
      const after = await pending;
      expect(await tab.evaluate("window.presses")).toBe(1);
      expect(isAshbyConfirmation(URL_, after)).toBe(true);
      expect(after.kind === "page" && after.shown?.html).toBe(
        "Your application was successfully submitted",
      );
      expect(await driver.screenshot?.()).toBeNull();
      // Offered once, by kind only (NS-602 item 1).
      expect(announced).toEqual(["captcha"]);
    },
    TIMEOUT_MS,
  );

  it(
    "expires without pressing submit a second time",
    async () => {
      const driver = await driverOn(challenge, undefined, undefined, 500);
      await driver.open(URL_);
      expect(await driver.fillAndSubmit(FILLS, RESUME)).toEqual({
        kind: "challenge",
        challenge: "captcha",
      });
      expect(await tab.evaluate("window.presses")).toBe(1);
      expect(await listVerifications(CANDIDATE)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it("refuses email verification controls owned by another form", async () => {
    const driver = await driverOn(SCRIPT);
    await driver.open(URL_);
    const candidateId = "synthetic-form-owner";
    const verify = liveVerification(
      tab,
      {
        candidateId,
        applicationId: "00000000-0000-4000-8000-000000000001",
        onLive: (check) => {
          announced.push(check);
        },
      },
      HOST,
    );
    for (const owner of ["input", "button"]) {
      await tab.setContent(`<form id="other" action="https://example.com/" target="other"></form>
          <dialog open><h2>Verify your email</h2>
          <input autocomplete="one-time-code" ${owner === "input" ? 'form="other"' : ""}>
          <button ${owner === "button" ? 'form="other"' : ""}>Verify</button></dialog>`);
      let done = false;
      const pending = verify(() => true, "mfa", Date.now() + 3000).finally(() => {
        done = true;
      });
      try {
        await vi.waitFor(async () => {
          if (!done && !(await listVerifications(candidateId)).length) throw Error("waiting");
        });
        expect(await listVerifications(candidateId)).toEqual([]);
      } finally {
        await pending;
      }
    }
    // Nothing was offered, so nothing is announced (NS-602 item 1).
    expect(announced).toEqual([]);
  });

  it(
    "takes a single email code for the same application without storing it or resubmitting",
    async () => {
      const driver = await driverOn(
        `${SCRIPT}
   window.presses=0;
   document.querySelector(".ashby-application-form-submit-button").addEventListener("click",()=>{
    window.presses++;
    document.body.innerHTML='<dialog open><h2>Verify your email</h2><input maxlength="6" autocomplete="one-time-code"><button>Verify</button></dialog>';
    document.querySelector("button").onclick=()=>{
      if(document.querySelector("input").value==="012345")document.body.innerText="Your application was\\nsuccessfully submitted. 012345";
    };
   });`,
        undefined,
        undefined,
        15000,
      );
      await driver.open(URL_);
      const pending = driver.fillAndSubmit(FILLS, RESUME);
      const candidate = CANDIDATE;
      const entry = await vi.waitFor(
        async () => {
          const [item] = await listVerifications(candidate);
          if (!item) throw Error("No code entry");
          return item;
        },
        { timeout: 10000, interval: 100 },
      );
      expect(entry).toMatchObject({ kind: "code" });
      const view = await verificationAction(candidate, entry.id, "session", { action: "view" });
      expect(view).toEqual({ kind: "code", digits: 6, ticket: expect.any(String) });
      const action = {
        action: "code" as const,
        ticket: (view as { ticket: string }).ticket,
        code: "012345",
      };
      expect(await verificationAction(candidate, entry.id, "session", action)).toEqual({
        entered: true,
      });
      const after = await pending;
      expect(isAshbyConfirmation(URL_, after)).toBe(true);
      if (after.kind === "page") {
        expect(after.shown?.html).toMatch(/Your application was\s+successfully submitted/);
        expect(after.shown?.html).not.toContain(action.code);
      }
      expect(await driver.screenshot?.()).toBeNull();
      expect(await tab.evaluate("window.presses")).toBe(1);
      // Offered once, by kind only: never the code (NS-602 item 1).
      expect(announced).toEqual(["email_code"]);
    },
    TIMEOUT_MS,
  );
});

describe("announceLive (NS-602 item 1)", () => {
  const binding = (onLive?: (check: "captcha" | "email_code") => void | Promise<void>) => ({
    candidateId: "synthetic",
    applicationId: "00000000-0000-4000-8000-000000000001",
    ...(onLive && { onLive }),
  });

  it("tells the hook the check's kind and nothing else", () => {
    const seen: unknown[][] = [];
    announceLive(
      binding((...args) => {
        seen.push(args);
      }),
      "captcha",
    );
    expect(seen).toEqual([["captcha"]]);
  });

  it("drops a hook that throws or rejects, and never waits for it", async () => {
    let settled = false;
    const slow = new Promise<void>((resolve) => setTimeout(resolve, 50)).then(() => {
      settled = true;
    });
    expect(() => {
      announceLive(
        binding(() => {
          throw new Error("synthetic");
        }),
        "captcha",
      );
      announceLive(
        binding(() => Promise.reject(new Error("synthetic"))),
        "email_code",
      );
      announceLive(
        binding(() => slow),
        "captcha",
      );
      announceLive(binding(), "captcha");
    }).not.toThrow();
    expect(settled).toBe(false);
    await slow;
  });
});
