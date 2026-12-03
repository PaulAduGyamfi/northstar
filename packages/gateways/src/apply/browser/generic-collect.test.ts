import { describe, expect, it } from "vitest";
import type { DomElement } from "./collect.js";
import {
  checkGenericCollected,
  collectGenericPage,
  GenericCollectedError,
} from "./generic-collect.js";
import { doc, el, type FakeElement } from "./test/dom.js";

// The general filler's page reader (NS-316 slice 7a) on the stand-in DOM. Synthetic pages only.

const URL_ = "https://careers.example.com/jobs/42/apply";

// A text node the stand-in DOM can point at by id (aria-labelledby, a legend).
const text = (tag: string, content: string, attrs: Record<string, string> = {}): FakeElement =>
  Object.assign(el(tag, attrs), { textContent: content });

const read = (forms: FakeElement[][], options: Parameters<typeof doc>[1] = {}) =>
  checkGenericCollected(collectGenericPage(null, doc(forms, options)), URL_);

describe("collectGenericPage and checkGenericCollected", () => {
  it("reads a plain form's fields with their kind, label, options and limits, in page order", () => {
    const result = read(
      [
        [
          el("input", { name: "first", type: "text", required: "" }, { label: "First name" }),
          el("input", { id: "mail", type: "email", "aria-label": "Email address" }),
          el("textarea", { name: "why", maxlength: "500", placeholder: "Why this role?" }),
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
          el("input", { name: "cv", type: "file", required: "" }, { label: "Resume" }),
          el("input", { type: "hidden", name: "token" }),
          el("button", { type: "submit" }),
        ],
      ],
      { formAttrs: { method: "POST", action: "/jobs/42/submit" } },
    );
    expect(result).toEqual({
      ok: true,
      formIndex: 0,
      page: {
        actionHost: "careers.example.com",
        method: "post",
        fields: [
          {
            locator: "first",
            kind: "text",
            required: true,
            label: "First name",
            options: [],
            maxLength: null,
          },
          {
            locator: "mail",
            kind: "text",
            required: false,
            label: "Email address",
            options: [],
            maxLength: null,
          },
          {
            locator: "why",
            kind: "textarea",
            required: false,
            label: "Why this role?",
            options: [],
            maxLength: 500,
          },
          {
            locator: "auth",
            kind: "select",
            required: false,
            label: null,
            options: ["Yes", "No"],
            maxLength: null,
          },
          {
            locator: "cv",
            kind: "file",
            required: true,
            label: "Resume",
            options: [],
            maxLength: null,
          },
        ],
      },
    });
  });

  it("joins radios by name into one group, with each one's label as an option and the legend as its label", () => {
    const fieldset = Object.assign(el("fieldset"), {
      getElementsByTagName: (name: string) =>
        name === "legend" ? [text("legend", "Will you need sponsorship?")] : [],
    }) as FakeElement;
    const yes = Object.assign(
      el("input", { type: "radio", name: "sponsor", required: "" }, { label: "Yes" }),
      { parentElement: fieldset as DomElement },
    );
    const no = Object.assign(el("input", { type: "radio", name: "sponsor" }, { label: "No" }), {
      parentElement: fieldset as DomElement,
    });
    const result = read([[yes, no]]);
    expect(result.ok && result.page.fields).toEqual([
      {
        locator: "sponsor",
        kind: "radio_group",
        required: true,
        label: "Will you need sponsorship?",
        options: ["Yes", "No"],
        maxLength: null,
      },
    ]);
  });

  it("reads a label named by aria-labelledby, and finds a control with neither name nor id by its place", () => {
    const heading = text("span", "Portfolio link", { id: "h1" });
    const result = read([[el("input", { type: "url", "aria-labelledby": "h1" })]], {
      others: [heading],
    });
    expect(result.ok && result.page.fields).toEqual([
      {
        locator: "@0",
        kind: "text",
        required: false,
        label: "Portfolio link",
        options: [],
        maxLength: null,
      },
    ]);
  });

  it("reads a label with a hidden character or a lookalike letter as no label, so it can map to nothing", () => {
    const result = read([
      [
        el("input", { name: "a" }, { label: "Are you authorized​ to work?" }),
        el("input", { name: "b" }, { label: "Are you аuthorized to work?" }),
      ],
    ]);
    expect(result.ok && result.page.fields.map((f) => f.label)).toEqual([null, null]);
  });

  it("refuses a form with an option it can't show, since options are picked by place", () => {
    expect(
      read([
        [
          el(
            "select",
            { name: "s" },
            {
              options: [
                ["1", "Yes‮"],
                ["2", "No"],
              ],
            },
          ),
        ],
      ]),
    ).toEqual({ ok: false, problem: "unreadable_option" });
  });

  it("refuses two fields with the same locator", () => {
    expect(read([[el("input", { name: "x" }), el("textarea", { name: "x" })]])).toEqual({
      ok: false,
      problem: "duplicate_locator",
    });
  });

  it("refuses a form with a field it can't name or fill: a radio with no name, or a multi-select", () => {
    expect([
      read([[el("input", { name: "a" }), el("input", { type: "radio" })]]),
      read([[el("input", { name: "a" }), el("select", { name: "m", multiple: "" })]]),
    ]).toEqual([
      { ok: false, problem: "unreachable_field" },
      { ok: false, problem: "unreachable_field" },
    ]);
  });

  it("refuses a form that posts over plain http, and reads a form with no method as get", () => {
    expect([
      read([[el("input", { name: "a" })]], {
        formAttrs: { action: "http://careers.example.com/x" },
      }),
      read([[el("input", { name: "a" })]]),
    ]).toEqual([
      { ok: false, problem: "insecure_action" },
      {
        ok: true,
        formIndex: 0,
        page: {
          actionHost: "careers.example.com",
          method: "get",
          fields: [
            {
              locator: "a",
              kind: "text",
              required: false,
              label: null,
              options: [],
              maxLength: null,
            },
          ],
        },
      },
    ]);
  });

  it("takes the largest form, says there is none when no form has a field, and skips hidden controls", () => {
    const search = [el("input", { name: "q", type: "text" })];
    const apply = [el("input", { name: "first" }), el("input", { name: "last" })];
    const hiddenOnly = [el("input", { name: "h", style: "display: none" })];
    expect([
      read([search, apply]).ok && (read([search, apply]) as { formIndex: number }).formIndex,
      read([hiddenOnly]),
    ]).toEqual([1, { ok: false, problem: "no_form" }]);
  });

  it("runs from its own source alone, as Playwright sends it into the page", () => {
    // No import or outside helper may be used: the page only gets the function's text.
    const isolated = new Function("d", `return (${collectGenericPage.toString()})(null, d);`) as (
      d: unknown,
    ) => unknown;
    const page = doc([[el("input", { name: "first" }, { label: "First name" })]]);
    expect(isolated(page)).toEqual(collectGenericPage(null, page));
  });

  it("throws on an answer outside the reader's shape, so a page can't pass anything else off", () => {
    expect(() =>
      checkGenericCollected(
        {
          forms: [
            {
              action: null,
              method: null,
              unreachable: 0,
              controls: [{ locator: "a", kind: "script" }],
            },
          ],
        },
        URL_,
      ),
    ).toThrow(GenericCollectedError);
  });
});
