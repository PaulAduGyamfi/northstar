import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ASHBY,
  ASHBY_LOCATION_LOCATOR,
  checkAshbyCollected,
  collectAshbyPage,
} from "./ashby-collect.js";

// Ashby's page reader (NS-373 slice 2a). Its in-page half runs in real Chromium on a synthetic page
// built from the 2026-12-10 recordings' structure (`specs/NS-373/spec.md`): Ashby's own classes,
// made-up labels and names, no network (every request is aborted and the proxy is a closed port).

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 60_000;
const PAGE_URL = "https://jobs.ashbyhq.com/globex/00000000-0000-4000-8000-000000000001/application";

let browser: Browser;
let tab: Page;
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the Ashby reader: install it first");
  // A loopback port bound and closed: the proxy, so nothing could reach the network.
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
  const context = await browser.newContext();
  await context.route("**/*", (route) => route.abort());
  tab = await context.newPage();
}, TIMEOUT_MS);
afterAll(async () => {
  await browser?.close();
});

// A required mark as the recording showed it: a generated class on the question's title.
const REQ = "_required_x1y2_91";
const title = (text: string, required: boolean, forId?: string) =>
  `<label class="ashby-application-form-question-title${required ? ` ${REQ}` : ""}"${
    forId ? ` for="${forId}"` : ""
  }>${text}</label>`;
const entry = (path: string, inner: string) =>
  `<div class="ashby-application-form-field-entry" data-field-path="${path}">${inner}</div>`;
const text = (path: string, label: string, required: boolean, own = false, type = "text") =>
  entry(
    path,
    `${title(label, required, `f-${path}`)}<input type="${type}" id="f-${path}" name="${path}"${
      own ? " required" : ""
    }>`,
  );
const yesNo = (path: string, label: string, name: string) =>
  entry(
    path,
    `${title(label, true)}<div class="ashby-application-form-input-yesno">` +
      `<button aria-pressed="false">Yes</button><button aria-pressed="false">No</button>` +
      `<input type="checkbox" name="${name}" tabindex="-1" style="display:none"></div>`,
  );
const radios = (name: string, label: string, options: string[], survey = false) =>
  `<div>${title(label, !survey)}<fieldset class="ashby-application-form-input-radio-group">${options
    .map(
      (o, i) =>
        `<div class="ashby-application-form-input-radio-group-option"><span>` +
        `<input type="radio" class="ashby-application-form-input-radio-group-option-radio" ` +
        `name="${name}" id="${name}-labeled-radio-${i}"></span>` +
        `<label for="${name}-labeled-radio-${i}">${o}</label></div>`,
    )
    .join("")}</fieldset></div>`;

const QUESTIONS = [
  text("_systemfield_name", "Name", true, true),
  text("_systemfield_email", "Email", true, true, "email"),
  entry(
    "_systemfield_resume",
    `${title("Resume", false, "_systemfield_resume")}<input type="file" id="_systemfield_resume" tabindex="-1">` +
      `<button class="ashby-application-form-input-file-dropzone-upload">Upload File</button>`,
  ),
  text("q-website", "Website", false),
  yesNo("q-authorized", "Are you authorized to work in the US?", "auth-box"),
  entry(
    "_systemfield_location",
    `${title("Where are you located?", true)}<input class="ashby-application-form-input-autocomplete" ` +
      `role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false">` +
      `<button>Clear</button>`,
  ),
  radios("q-heard", "How did you hear about us?", ["A friend", "A job board"]),
  entry(
    "q-why",
    `${title("Why do you want to work here?", true, "f-why")}<textarea id="f-why" name="q-why" maxlength="2000"></textarea>`,
  ),
];

// The whole page: the uploader outside the container, the application container, the submit
// button after it, and the voluntary survey in its own container.
const pageHtml = (
  questions: string[] = QUESTIONS,
  options: { extraInContainer?: string; submits?: number; form?: boolean } = {},
) => {
  const app =
    `<div class="ashby-application-form-autofill-uploader"><div class="ashby-application-form-autofill-input-root">` +
    `<input type="file" tabindex="-1"><button>Autofill from resume</button></div></div>` +
    `<div class="ashby-application-form-container"><div class="ashby-application-form-section-container">` +
    `${questions.join("")}${options.extraInContainer ?? ""}</div></div>` +
    `<button class="ashby-application-form-submit-button">Submit Application</button>`.repeat(
      options.submits ?? 1,
    ) +
    `<div class="ashby-survey-form-container"><div class="ashby-application-form-container">` +
    `<div class="ashby-application-form-section-container">` +
    `${radios("survey-q", "Voluntary question", ["Option A", "Option B"], true)}</div></div></div>`;
  const body = options.form ? `<form>${app}</form>` : `<div id="form" role="tabpanel">${app}</div>`;
  return `<!doctype html><html><body>${body}</body></html>`;
};

// The reader's answer for a page, run from its own source as the driver runs it.
async function read(html: string): Promise<unknown> {
  await tab.setContent(html);
  return tab.evaluate(`(${collectAshbyPage.toString()})(null)`);
}

describe.runIf(RUNS)("collectAshbyPage on a page built like the recording", () => {
  it(
    "reads Ashby's questions as the general filler's first page, leaving out the uploader and the survey",
    async () => {
      expect(checkAshbyCollected(await read(pageHtml()), PAGE_URL)).toEqual({
        ok: true,
        marksTrusted: true,
        page: {
          actionHost: "jobs.ashbyhq.com",
          method: "post",
          fields: [
            {
              locator: "_systemfield_name",
              kind: "text",
              required: true,
              label: "Name",
              options: [],
              maxLength: null,
            },
            {
              locator: "_systemfield_email",
              kind: "text",
              required: true,
              label: "Email",
              options: [],
              maxLength: null,
            },
            {
              locator: "_systemfield_resume",
              kind: "file",
              required: false,
              label: "Resume",
              options: [],
              maxLength: null,
            },
            {
              locator: "q-website",
              kind: "text",
              required: false,
              label: "Website",
              options: [],
              maxLength: null,
            },
            {
              locator: "auth-box",
              kind: "radio_group",
              required: true,
              label: "Are you authorized to work in the US?",
              options: ["Yes", "No"],
              maxLength: null,
            },
            {
              locator: ASHBY_LOCATION_LOCATOR,
              kind: "combobox",
              required: true,
              label: "Where are you located?",
              options: [],
              maxLength: null,
            },
            {
              locator: "q-heard",
              kind: "radio_group",
              required: true,
              label: "How did you hear about us?",
              options: ["A friend", "A job board"],
              maxLength: null,
            },
            {
              locator: "q-why",
              kind: "textarea",
              required: true,
              label: "Why do you want to work here?",
              options: [],
              maxLength: 2000,
            },
          ],
        },
      });
    },
    TIMEOUT_MS,
  );

  it(
    "treats every question as required when the name field's title has no required mark",
    async () => {
      const unmarked = [text("_systemfield_name", "Name", false, true), ...QUESTIONS.slice(1)];
      const answer = checkAshbyCollected(await read(pageHtml(unmarked)), PAGE_URL);
      expect(answer.ok && answer.page.fields.map((f) => f.required)).toEqual(Array(8).fill(true));
    },
    TIMEOUT_MS,
  );

  it(
    "refuses the page when a control sits in the container outside any question",
    async () => {
      const html = pageHtml(QUESTIONS, { extraInContainer: `<input type="text" name="loose">` });
      expect(checkAshbyCollected(await read(html), PAGE_URL)).toEqual({
        ok: false,
        problem: "unreachable_field",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "refuses a question whose controls are a shape the recordings never showed",
    async () => {
      const select = entry(
        "q-pick",
        `${title("Pick one", true)}<select name="q-pick"><option>A</option></select>`,
      );
      expect(checkAshbyCollected(await read(pageHtml([...QUESTIONS, select])), PAGE_URL)).toEqual({
        ok: false,
        problem: "unreachable_field",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "refuses the page when the voluntary survey sits inside the application container",
    async () => {
      const survey =
        `<div class="ashby-survey-form-container">` +
        `${radios("survey-in", "Voluntary question", ["Option A", "Option B"], true)}</div>`;
      expect(
        checkAshbyCollected(
          await read(pageHtml(QUESTIONS, { extraInContainer: survey })),
          PAGE_URL,
        ),
      ).toEqual({ ok: false, problem: "unreachable_field" });
    },
    TIMEOUT_MS,
  );

  it(
    "refuses a page with two Ashby submit buttons",
    async () => {
      expect(
        checkAshbyCollected(await read(pageHtml(QUESTIONS, { submits: 2 })), PAGE_URL),
      ).toEqual({
        ok: false,
        problem: "submits",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "leaves a page with a form element to the form readers",
    async () => {
      expect(
        checkAshbyCollected(await read(pageHtml(QUESTIONS, { form: true })), PAGE_URL),
      ).toEqual({
        ok: false,
        problem: "has_form",
      });
    },
    TIMEOUT_MS,
  );
});

// Pages the reader must refuse, each changed from the recorded shape in one way.
const swap = (index: number, question: string) =>
  QUESTIONS.map((q, i) => (i === index ? question : q));
const REFUSED: [string, string, string][] = [
  [
    "a text field hidden from sight, like a robots-only trap",
    pageHtml(
      swap(
        3,
        text("q-website", "Website", false).replace("<input ", '<input style="visibility:hidden" '),
      ),
    ),
    "unreachable_field",
  ],
  [
    "two radio groups under one parent with one title between them",
    pageHtml(
      swap(
        6,
        radios("q-heard", "How did you hear about us?", ["A friend", "A job board"]).replace(
          "</fieldset></div>",
          `</fieldset><fieldset class="ashby-application-form-input-radio-group"><div><input type="radio" name="q-other" id="q-other-0"><label for="q-other-0">Other</label></div></fieldset></div>`,
        ),
      ),
    ),
    "unreachable_field",
  ],
  [
    "a text field whose title names another control",
    pageHtml(
      swap(
        3,
        text("q-website", "Website", false).replace('for="f-q-website"', 'for="f-elsewhere"'),
      ),
    ),
    "unreachable_field",
  ],
  [
    "a combobox outside the location entry",
    pageHtml(swap(3, (QUESTIONS[5] ?? "").replace("_systemfield_location", "q-place"))),
    "unreachable_field",
  ],
  [
    "Yes and No buttons in the other order",
    pageHtml(
      swap(
        4,
        (QUESTIONS[4] ?? "").replace(
          '<button aria-pressed="false">Yes</button><button aria-pressed="false">No</button>',
          '<button aria-pressed="false">No</button><button aria-pressed="false">Yes</button>',
        ),
      ),
    ),
    "unreachable_field",
  ],
  [
    "a radio with no label",
    pageHtml(
      swap(
        6,
        (QUESTIONS[6] ?? "").replace(
          '<label for="q-heard-labeled-radio-1">A job board</label>',
          "",
        ),
      ),
    ),
    "unreachable_field",
  ],
  [
    "a question inside another question",
    pageHtml(
      swap(3, entry("q-outer", `${title("Outer", true)}${text("q-website", "Website", false)}`)),
    ),
    "unreachable_field",
  ],
  [
    "two application containers",
    pageHtml().replace(
      '<button class="ashby-application-form-submit-button">',
      `<div class="ashby-application-form-container"></div><button class="ashby-application-form-submit-button">`,
    ),
    "no_application",
  ],
  [
    "only the voluntary survey and no application",
    pageHtml().replace(
      /<div class="ashby-application-form-container"><div class="ashby-application-form-section-container">.*?<\/div><\/div><button/,
      "<button",
    ),
    "no_application",
  ],
];

// A field whose name can't be its locator is found by its own id, as the general reader does.
const websiteLocator = async (html: string) => {
  const answer = checkAshbyCollected(await read(html), PAGE_URL);
  return answer.ok ? answer.page.fields[3]?.locator : answer.problem;
};

describe.runIf(RUNS)("collectAshbyPage's locators", () => {
  it(
    "finds a field by its id when another control in the page carries its name",
    async () => {
      const html = pageHtml().replace("</body>", `<input type="text" name="q-website"></body>`);
      expect(await websiteLocator(html)).toBe("f-q-website");
    },
    TIMEOUT_MS,
  );

  it(
    "never uses a name shaped like the location box's own locator",
    async () => {
      expect(await websiteLocator(pageHtml(swap(3, text("path:x", "Website", false))))).toBe(
        "f-path:x",
      );
    },
    TIMEOUT_MS,
  );
});

describe.runIf(RUNS)("collectAshbyPage refuses a page that differs from the recording", () => {
  it.each(REFUSED)(
    "refuses %s",
    async (_case, html, problem) => {
      expect(checkAshbyCollected(await read(html), PAGE_URL)).toEqual({ ok: false, problem });
    },
    TIMEOUT_MS,
  );
});

describe("checkAshbyCollected", () => {
  it("refuses an answer whose Ashby facts aren't counts", () => {
    const answer = {
      forms: [],
      ashby: { forms: "0", containers: 1, surveys: 0, submits: 1, marksTrusted: true },
    };
    expect(checkAshbyCollected(answer, PAGE_URL)).toEqual({ ok: false, problem: "bad_facts" });
  });

  // The in-page reader can't import ASHBY, so it keeps its own copy of the class names.
  it("uses every one of Ashby's class names and the location path the driver uses", () => {
    const source = collectAshbyPage.toString();
    expect(Object.values(ASHBY).filter((name) => !source.includes(name))).toEqual([]);
  });
});
