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
import { ashbyChoose, ashbyValueOf } from "./ashby-fill.js";
import {
  education,
  entry,
  pageHtml,
  pathCheckboxes,
  pathRadios,
  phoneWithConsent,
  QUESTIONS,
  radios,
  text,
  title,
} from "./test/ashby-page.js";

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
    "leaves an optional checkbox survey with individually named controls blank",
    async () => {
      const group = (required: boolean) =>
        `<fieldset class="${ASHBY.checkboxGroup}">${title("Voluntary question", required)}` +
        `<input type="checkbox" name="Choice one"><input type="checkbox" name="Choice two"></fieldset>`;
      const readGroup = async (required: boolean) =>
        checkAshbyCollected(await read(pageHtml([...QUESTIONS, group(required)])), PAGE_URL);
      expect(await readGroup(false)).toEqual(checkAshbyCollected(await read(pageHtml()), PAGE_URL));
      expect(await readGroup(true)).toEqual({ ok: false, problem: "unreachable_field" });
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the application shape stable across regenerated optional survey names",
    async () => {
      const prefix = (n: string) => `${n.repeat(8)}-0000-4000-8000-000000000001`;
      const group = (n: string, optional = true) =>
        radios(
          `${prefix(n)}_${prefix("c")}`,
          "Voluntary Self-Identification",
          ["A", "B"],
          optional,
        );
      const collect = async (question: string) =>
        checkAshbyCollected(await read(pageHtml([...QUESTIONS, question])), PAGE_URL);
      const baseline = checkAshbyCollected(await read(pageHtml()), PAGE_URL);
      expect(await collect(group("a"))).toEqual(baseline);
      expect(await collect(group("b"))).toEqual(baseline);
      expect(await collect(group("b", false))).not.toEqual(baseline);
      expect(
        await collect(group("b").replace('<input type="radio"', '<input checked type="radio"')),
      ).not.toEqual(baseline);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the resume field stable when Ashby renders Replace and Remove buttons after attachment, and still refuses extra inputs",
    async () => {
      const baseline = checkAshbyCollected(await read(pageHtml()), PAGE_URL);
      const attached = [
        ...QUESTIONS.slice(0, 2),
        entry(
          "_systemfield_resume",
          `${title("Resume", false, "_systemfield_resume")}` +
            `<button>Remove</button>` +
            `<input type="file" id="_systemfield_resume" tabindex="-1">` +
            `<button class="ashby-application-form-input-file-dropzone-upload">Replace</button>`,
        ),
        ...QUESTIONS.slice(3),
      ];
      expect(checkAshbyCollected(await read(pageHtml(attached)), PAGE_URL)).toEqual(baseline);

      const extraInput = [
        ...QUESTIONS.slice(0, 2),
        entry(
          "_systemfield_resume",
          `${title("Resume", false, "_systemfield_resume")}` +
            `<input type="file" id="_systemfield_resume" tabindex="-1">` +
            `<button>Replace</button><input type="text" name="unexpected">`,
        ),
        ...QUESTIONS.slice(3),
      ];
      expect(checkAshbyCollected(await read(pageHtml(extraInput)), PAGE_URL)).toEqual({
        ok: false,
        problem: "unreachable_field",
      });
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
    "a submit button hidden from sight",
    pageHtml().replace(
      '<button class="ashby-application-form-submit-button">',
      '<button class="ashby-application-form-submit-button" style="display:none">',
    ),
    "submits",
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

// NS-462, from the 2026-12-16 recordings: two shapes Northstar leaves alone, and only as recorded.
const PHONE = phoneWithConsent("q-phone", "q-phone-texting");
const fieldsOf = async (html: string) => {
  const answer = checkAshbyCollected(await read(html), PAGE_URL);
  return answer.ok
    ? answer.page.fields.map((f) => [f.locator, f.kind, f.required])
    : (answer as { problem: string }).problem;
};
const withExtra = (extra: string[]) => pageHtml([...QUESTIONS, ...extra]);
const BASE_FIELDS = [
  ["_systemfield_name", "text", true],
  ["_systemfield_email", "text", true],
  ["_systemfield_resume", "file", false],
  ["q-website", "text", false],
  ["auth-box", "radio_group", true],
  [ASHBY_LOCATION_LOCATOR, "combobox", true],
  ["q-heard", "radio_group", true],
  ["q-why", "textarea", true],
];

describe.runIf(RUNS)(
  "collectAshbyPage leaves Ashby's consent and education blocks alone (NS-462)",
  () => {
    it(
      "reads a phone entry with unticked texting-consent radios as its one required phone box",
      async () => {
        expect(await fieldsOf(withExtra([PHONE]))).toEqual([
          ...BASE_FIELDS,
          ["q-phone", "text", true],
        ]);
      },
      TIMEOUT_MS,
    );

    it(
      "reads an optional, blank education history block as no field",
      async () => {
        expect(await fieldsOf(withExtra([education()]))).toEqual(BASE_FIELDS);
      },
      TIMEOUT_MS,
    );

    it.each([
      ["a ticked consent radio", phoneWithConsent("q-phone", "q-phone-texting", { checked: true })],
      [
        "a required consent radio",
        phoneWithConsent("q-phone", "q-phone-texting", { required: true }),
      ],
      ["a third consent radio", phoneWithConsent("q-phone", "q-phone-texting", { third: true })],
      [
        "a consent radio marked aria-required",
        phoneWithConsent("q-phone", "q-phone-texting", { ariaRequired: true }),
      ],
      [
        "an education block whose month list has no empty first option",
        education({ noPlaceholder: true }),
      ],
      ["a required education block", education({ required: true })],
      ["an education block with a degree typed", education({ degree: "BSc" })],
      ["an education block with a month chosen", education({ month: true })],
      ["an education block with its box ticked", education({ student: true })],
      [
        "an education block with a required question inside it",
        education().replace(
          '<label class="ashby-application-form-question-title" for="edu-degree">',
          '<label class="ashby-application-form-question-title _required_x1y2_91" for="edu-degree">',
        ),
      ],
      [
        "consent radios under a question that isn't the phone",
        phoneWithConsent("q-phone", "q-phone-texting").replace('type="tel"', 'type="text"'),
      ],
    ])(
      "refuses %s",
      async (_case, extra) => {
        expect(await fieldsOf(withExtra([extra]))).toBe("unreachable_field");
      },
      TIMEOUT_MS,
    );

    it(
      "refuses consent radios whose name another control in the page also carries",
      async () => {
        const html = withExtra([PHONE]).replace(
          "</body>",
          `<input type="hidden" name="q-phone-texting"></body>`,
        );
        expect(await fieldsOf(html)).toBe("unreachable_field");
      },
      TIMEOUT_MS,
    );
  },
);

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

// NS-466, from Plaid's 2026-12-17 recording: checkbox questions found by their field path.
const OFFICES = ["San Francisco HQ", "New York City Office", "Seattle Office"];
const WHERE = pathCheckboxes("q-where", "Preferred Work Location", OFFICES);
const WHERE_TOO = pathCheckboxes("q-where-too", "Preferred Location(s)", [...OFFICES, "London"]);

describe.runIf(RUNS)("collectAshbyPage's checkbox questions found by their path (NS-466)", () => {
  it(
    "reads two questions offering the same options by their paths, as required choices",
    async () => {
      const answer = checkAshbyCollected(await read(withExtra([WHERE, WHERE_TOO])), PAGE_URL);
      expect(answer.ok ? answer.page.fields.slice(-2) : answer).toEqual([
        {
          locator: "path:q-where",
          kind: "checkbox_group",
          required: true,
          label: "Preferred Work Location",
          options: OFFICES,
          maxLength: null,
        },
        {
          locator: "path:q-where-too",
          kind: "checkbox_group",
          required: true,
          label: "Preferred Location(s)",
          options: [...OFFICES, "London"],
          maxLength: null,
        },
      ]);
    },
    TIMEOUT_MS,
  );

  it.each([
    [
      "a box whose name isn't its option's words",
      pathCheckboxes("q-where", "Where?", OFFICES, { names: ["a", "b", "c"] }),
    ],
    [
      "a title that names another path",
      pathCheckboxes("q-where", "Where?", OFFICES, { titleFor: "q-other" }),
    ],
    [
      "two options saying the same words",
      pathCheckboxes("q-where", "Where?", ["Seattle Office", "Seattle Office"]),
    ],
    [
      "one of Ashby's own system field paths",
      pathCheckboxes("_systemfield_location", "Where?", OFFICES),
    ],
    ["a path another element also carries", `${WHERE}<div data-field-path="q-where"></div>`],
    [
      "another question beside the fieldset in its holder",
      WHERE.replace("</fieldset>", `</fieldset>${text("q-other", "Other", false)}`),
    ],
  ])(
    "refuses %s",
    async (_case, question) => {
      expect(checkAshbyCollected(await read(withExtra([question])), PAGE_URL)).toEqual({
        ok: false,
        problem: "unreachable_field",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "ticks only the approved option of a path question and reads it back",
    async () => {
      await read(withExtra([WHERE, WHERE_TOO]));
      const size = await tab.evaluate(
        `(${ashbyChoose.toString()})({ locator: "path:q-where", index: 1, expected: 3 })`,
      );
      const mine = await tab.evaluate(`(${ashbyValueOf.toString()})({ locator: "path:q-where" })`);
      const other = await tab.evaluate(
        `(${ashbyValueOf.toString()})({ locator: "path:q-where-too" })`,
      );
      expect([size, mine, other]).toEqual([
        3,
        { count: 3, text: null, chosen: [1] },
        { count: 4, text: null, chosen: [] },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "ticks exactly the approved options of a path question and clears the rest (NS-498)",
    async () => {
      await read(withExtra([WHERE_TOO]));
      const choose = (index: string) =>
        tab.evaluate(
          `(${ashbyChoose.toString()})({ locator: "path:q-where-too", index: ${index}, expected: 4 })`,
        );
      // One the page or an earlier step ticked, which Paul didn't choose.
      await choose("1");
      const sizes = [await choose("[0]"), await choose("[0, 3]")];
      const now = await tab.evaluate(
        `(${ashbyValueOf.toString()})({ locator: "path:q-where-too" })`,
      );
      expect([sizes, now]).toEqual([[4, 4], { count: 4, text: null, chosen: [0, 3] }]);
    },
    TIMEOUT_MS,
  );

  it(
    "touches nothing when the path question's size isn't the approved one",
    async () => {
      await read(withExtra([WHERE]));
      const size = await tab.evaluate(
        `(${ashbyChoose.toString()})({ locator: "path:q-where", index: 0, expected: 4 })`,
      );
      const ticked = await tab.evaluate(`document.querySelectorAll("input:checked").length`);
      expect([size, ticked]).toEqual([3, 0]);
    },
    TIMEOUT_MS,
  );
});

// NS-532, from a look at two public Ashby pages on 2026-12-18: radios named by a random id that is
// new on every load, then the question's field path.
const RATINGS = ["1 - Below average", "2 - Average", "N/A - Can't say"];
const rate = (shape: Parameters<typeof pathRadios>[3] = {}, path = "q-rate") =>
  pathRadios(path, "How would you rate us?", RATINGS, shape);

describe.runIf(RUNS)("collectAshbyPage's radio questions found by their path (NS-532)", () => {
  const lastField = async (question: string) => {
    const answer = checkAshbyCollected(await read(withExtra([question])), PAGE_URL);
    return answer.ok ? answer.page.fields.at(-1) : answer;
  };

  it.each(["q-rate", "_systemfield_recording_consent"])(
    "gives the question %s the same locator on every load",
    async (path) => {
      const first = await lastField(rate({ load: "a" }, path));
      expect(first).toEqual({
        locator: `path:${path}`,
        kind: "radio_group",
        required: true,
        label: "How would you rate us?",
        options: RATINGS,
        maxLength: null,
      });
      expect(await lastField(rate({ load: "b" }, path))).toEqual(first);
    },
    TIMEOUT_MS,
  );

  it.each([
    ["a title that names another path", rate({ titleFor: "q-other" })],
    ["a name that ends in another path", rate({ named: "q-other" })],
    ["a path another element also carries", `${rate()}<div data-field-path="q-rate"></div>`],
    ["the location box's own path", rate({}, "_systemfield_location")],
  ])(
    "keeps the radios' own name for %s",
    async (_case, question) => {
      const field = await lastField(question);
      expect(field && "locator" in field ? field.locator : field).toMatch(/^aaaaaaaa-/);
    },
    TIMEOUT_MS,
  );

  it(
    "still leaves alone a blank optional self-identification question found by a path",
    async () => {
      const path = "cccccccc-0000-4000-8000-000000000001";
      const survey = pathRadios(path, "Voluntary Self-Identification", ["A", "B"], {
        required: false,
      });
      expect(checkAshbyCollected(await read(withExtra([survey])), PAGE_URL)).toEqual(
        checkAshbyCollected(await read(withExtra([])), PAGE_URL),
      );
    },
    TIMEOUT_MS,
  );

  it(
    "chooses the approved radio by the saved locator on a later load and reads it back",
    async () => {
      const saved = await lastField(rate({ load: "a" }));
      const locator = JSON.stringify(saved && "locator" in saved ? saved.locator : null);
      await read(withExtra([rate({ load: "b" }), WHERE]));
      const choose = (expected: number) =>
        tab.evaluate(
          `(${ashbyChoose.toString()})({ locator: ${locator}, index: 2, expected: ${expected} })`,
        );
      const value = () => tab.evaluate(`(${ashbyValueOf.toString()})({ locator: ${locator} })`);
      // Another size than the approved one touches nothing.
      expect([await choose(4), await value()]).toEqual([3, { count: 3, text: null, chosen: [] }]);
      expect([await choose(3), await value()]).toEqual([3, { count: 3, text: null, chosen: [2] }]);
    },
    TIMEOUT_MS,
  );
});
