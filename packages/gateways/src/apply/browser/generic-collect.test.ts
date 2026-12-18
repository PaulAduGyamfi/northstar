import { genericOptionLimit, MAX_LABEL_CHARS } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { DomElement } from "./collect.js";
import {
  checkGenericCollected,
  collectGenericPage,
  GENERIC_COLLECT_LIMITS,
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
      formCount: 1,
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

  it("keeps the entire country list or refuses it, including an ambiguous last option", () => {
    const choices = Array.from({ length: 249 }, (_, i) => `Place ${i}`);
    const select = (label: string, labels: string[]) =>
      read([
        [
          el(
            "select",
            { name: "place" },
            { label, options: labels.map((text, i) => [String(i), text]) },
          ),
        ],
      ]);
    const result = select("Country *", choices);
    expect(result.ok && result.page.fields[0]?.options).toEqual(choices);
    expect(select("Country", [...choices, "PLACE 0"])).toEqual({
      ok: false,
      problem: "unreadable_option",
    });
    // Any dropdown may hold the whole list (NS-496), not only one labelled "Country".
    const preferred = select("Preferred country", choices);
    expect(preferred.ok && preferred.page.fields[0]?.options).toEqual(choices);
    const many = Array.from({ length: 5001 }, (_, i) => `Place ${i}`);
    expect(select("Country", many)).toEqual({ ok: false, problem: "too_many_options" });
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

  it("finds controls by place when a name or id isn't one element's alone", () => {
    const result = read([
      [
        el("input", { name: "x" }),
        el("textarea", { name: "x" }),
        el("input", { id: "y" }),
        el("input", { id: "y" }),
        // An id another element uses as its name.
        el("input", { id: "z" }),
        el("input", { type: "hidden", name: "z" }),
      ],
    ]);
    expect(result.ok && result.page.fields.map((f) => f.locator)).toEqual([
      "@0",
      "@1",
      "@2",
      "@3",
      "@4",
    ]);
  });

  it("refuses an answer naming two fields with the same locator", () => {
    const control = {
      locator: "a",
      kind: "text",
      required: false,
      label: "",
      options: [],
      maxLength: null,
    };
    const form = { action: null, method: null, unreachable: 0, controls: [control, control] };
    expect(checkGenericCollected({ forms: [form] }, URL_)).toEqual({
      ok: false,
      problem: "duplicate_locator",
    });
  });

  it("refuses a form whose radios are hidden, or that mixes a radio and a checkbox under one name", () => {
    expect([
      read([[el("input", { type: "radio", name: "s", class: "sr-only" }, { label: "Yes" })]]),
      read([
        [
          el("input", { type: "radio", name: "s" }, { label: "Yes" }),
          el("input", { type: "checkbox", name: "s" }, { label: "No" }),
        ],
      ]),
    ]).toEqual([
      { ok: false, problem: "unreachable_field" },
      { ok: false, problem: "unreachable_field" },
    ]);
  });

  it("leaves out an optional hidden text field, and a disabled or read-only one", () => {
    const result = read([
      [
        el("input", { name: "a" }),
        el("input", { name: "trap", class: "hidden" }),
        el("input", { name: "off", disabled: "" }),
        el("input", { name: "fixed", readonly: "" }),
      ],
    ]);
    expect(result.ok && result.page.fields.map((f) => f.locator)).toEqual(["a"]);
  });

  it("leaves out an optional field in a hidden section, and keeps a required one and an upload", () => {
    const section = (attrs: Record<string, string>) =>
      Object.assign(el("div", {}), {
        parentElement: Object.assign(el("div", attrs), { parentElement: null }) as DomElement,
      }) as DomElement;
    const inside = (attrs: Record<string, string>, field: FakeElement) =>
      Object.assign(field, { parentElement: section(attrs) });
    const result = read([
      [
        el("input", { name: "a" }),
        inside({ style: "display: none;" }, el("input", { name: "signature" })),
        inside({ hidden: "" }, el("textarea", { name: "more" })),
        inside({ hidden: "" }, el("input", { name: "needed", required: "" })),
        inside({ hidden: "" }, el("input", { name: "cv", type: "file" })),
        // A dialog over the page marks it `aria-hidden`, though the form still shows behind it.
        inside({ "aria-hidden": "true" }, el("input", { name: "behind" })),
      ],
    ]);
    expect(result.ok && result.page.fields.map((f) => f.locator)).toEqual([
      "a",
      "needed",
      "cv",
      "behind",
    ]);
    expect(result.ok && result.undrawn).toBe(2);
    // A kind the filler can't fill still refuses the form, hidden section or not.
    const several = inside({ hidden: "" }, el("select", { name: "langs", multiple: "" }));
    expect(read([[el("input", { name: "a" }), several]])).toEqual({
      ok: false,
      problem: "unreachable_field",
    });
    const onlyHidden = inside({ hidden: "" }, el("input", { name: "x" }));
    expect(read([[onlyHidden]])).toEqual({ ok: false, problem: "no_form" });
  });

  it("takes a group's label from its radiogroup and a member's own aria-label as its option", () => {
    const group = Object.assign(el("div", { role: "radiogroup", "aria-label": "Start date" }), {
      parentElement: null,
    }) as FakeElement;
    const member = (label: string) =>
      Object.assign(el("input", { type: "radio", name: "start", "aria-label": label }), {
        parentElement: group as DomElement,
      });
    const result = read([[member("Now"), member("Later")]]);
    expect(result.ok && result.page.fields.map((f) => [f.label, f.options])).toEqual([
      ["Start date", ["Now", "Later"]],
    ]);
  });

  it("leaves a disabled option out of a select's choices, and reads a lone checkbox's label as its question", () => {
    const select = el(
      "select",
      { name: "s" },
      {
        options: [
          ["a", "A"],
          ["b", "B"],
        ],
      },
    );
    select.options = [
      { text: "A", value: "a", disabled: true },
      { text: "B", value: "b" },
    ] as { text: string; value: string }[];
    const result = read([
      [select, el("input", { type: "checkbox", name: "agree" }, { label: "I agree" })],
    ]);
    expect(result.ok && result.page.fields.map((f) => [f.label, f.options])).toEqual([
      [null, ["B"]],
      ["I agree", ["I agree"]],
    ]);
  });

  it("refuses an action on an address or a one-word host, and keeps no length limit above the package's", () => {
    expect([
      read([[el("input", { name: "a" })]], { formAttrs: { action: "https://203.0.113.9/x" } }),
      read([[el("input", { name: "a" })]], { formAttrs: { action: "javascript:void(0)" } }),
      (() => {
        const r = read([[el("input", { name: "a", maxlength: "5000000" })]]);
        return r.ok && r.page.fields[0]?.maxLength;
      })(),
    ]).toEqual([
      { ok: false, problem: "insecure_action" },
      { ok: false, problem: "insecure_action" },
      null,
    ]);
  });

  it("takes the first of two equally large forms", () => {
    const a = [el("input", { name: "a" })];
    const b = [el("input", { name: "b" })];
    const r = read([a, b]);
    expect(r.ok && r.formIndex).toBe(0);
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
        formCount: 1,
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

  it("reads a label longer than the limit as no label, never a cut one that could drop its last words", () => {
    // Over the question label limit (1,000 since NS-490): the reader cuts it, so it's read as none.
    const long = `Do you require sponsorship ${"to work here ".repeat(80)}not`;
    const result = read([[el("input", { name: "a" }, { label: long })]]);
    expect(result.ok && result.page.fields[0]?.label).toBe(null);
  });

  it("keeps a whole consent question longer than an option may be (NS-490)", () => {
    const consent =
      "Stay Connected | To ensure you receive status updates and interview invitations, please add no-reply@careers.example and the @example.com domain to your safe sender list and check your spam/junk folders regularly.";
    expect(consent.length).toBeGreaterThan(MAX_LABEL_CHARS);
    const result = read([[el("input", { name: "a" }, { label: consent })]]);
    expect(result.ok && result.page.fields[0]?.label).toBe(consent);
  });

  it("reads a cut label ending in a space as none, judging its length before trimming (NS-490)", () => {
    // What the page's reader sends when its cut falls on a space: 1,000 characters, the last a space.
    const cut = `Do you agree ${"x".repeat(GENERIC_COLLECT_LIMITS.chars - 15)} `;
    expect(cut.length).toBe(GENERIC_COLLECT_LIMITS.chars - 1);
    const label = `${cut} `;
    expect(label.length).toBe(GENERIC_COLLECT_LIMITS.chars);
    const control = {
      locator: "a",
      kind: "text",
      required: false,
      label,
      options: [],
      maxLength: null,
    };
    const form = { action: null, method: null, unreachable: 0, controls: [control] };
    const result = checkGenericCollected({ forms: [form] }, URL_);
    expect(result.ok && result.page.fields[0]?.label).toBe(null);
  });

  it("reads a label named by aria-labelledby and cut on a space as none (NS-490)", () => {
    const words = `Do you agree ${"x".repeat(GENERIC_COLLECT_LIMITS.chars - 14)} not`;
    const named = text("span", words, { id: "q" });
    const result = read([[el("input", { name: "a", "aria-labelledby": "q" })]], {
      others: [named],
    });
    expect(result.ok && result.page.fields[0]?.label).toBe(null);
  });

  it("reads a label exactly as long as the reader's cut as none, since it may have been cut (NS-490)", () => {
    const atCut = `Do you agree ${"x".repeat(GENERIC_COLLECT_LIMITS.chars - 13)}`;
    expect(atCut.length).toBe(GENERIC_COLLECT_LIMITS.chars);
    const result = read([[el("input", { name: "a" }, { label: atCut })]]);
    expect(result.ok && result.page.fields[0]?.label).toBe(null);
  });

  it("refuses a form whose options can't each be told apart: too long, alike, or with lookalike letters", () => {
    const select = (options: [string, string][]) => [[el("select", { name: "s" }, { options })]];
    expect([
      read(
        select([
          ["1", `Yes ${"x".repeat(200)}`],
          ["2", "No"],
        ]),
      ),
      read(
        select([
          ["1", "Yes"],
          ["2", "yes "],
        ]),
      ),
      read(
        select([
          ["1", "Yes"],
          ["2", "Yеs"],
        ]),
      ),
    ]).toEqual([
      { ok: false, problem: "unreadable_option" },
      { ok: false, problem: "unreadable_option" },
      { ok: false, problem: "unreadable_option" },
    ]);
  });

  it("never uses a name or id starting with @ as a locator, so none can pass for another control's place", () => {
    const result = read([
      [el("input", { name: "first" }), el("input", { name: "@0" }), el("input", { id: "@1" })],
    ]);
    expect(result.ok && result.page.fields.map((f) => f.locator)).toEqual(["first", "@1", "@2"]);
  });

  it("groups a radio named like an object's own key as any other name", () => {
    const result = read([[el("input", { type: "radio", name: "__proto__" }, { label: "Yes" })]]);
    expect(result.ok && result.page.fields.map((f) => [f.locator, f.options])).toEqual([
      ["__proto__", ["Yes"]],
    ]);
  });

  it("refuses a form method that is neither get nor post", () => {
    expect(read([[el("input", { name: "a" })]], { formAttrs: { method: "dialog" } })).toEqual({
      ok: false,
      problem: "bad_method",
    });
  });

  it("refuses an answer over the total budget, however its forms split it", () => {
    const control = {
      locator: "a",
      kind: "text",
      required: false,
      label: "x".repeat(1000),
      options: [],
      maxLength: null,
    };
    const form = {
      action: null,
      method: null,
      unreachable: 0,
      controls: Array.from({ length: 500 }, () => control),
    };
    expect(checkGenericCollected({ forms: [form, form, form] }, URL_)).toEqual({
      ok: false,
      problem: "too_large",
    });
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

// Only a site reader that names the kind may report a combobox (Ashby's location box, NS-373).
describe("checkGenericCollected's kinds", () => {
  it("never lets the general reader report a combobox", () => {
    const answer = {
      forms: [
        {
          action: null,
          method: "post",
          unreachable: 0,
          controls: [
            {
              locator: "place",
              kind: "combobox",
              required: true,
              label: "Place",
              options: [],
              maxLength: null,
            },
          ],
        },
      ],
    };
    expect(() => checkGenericCollected(answer, URL_)).toThrow(GenericCollectedError);
  });
});

// NS-468: Lever's form (recorded 2026-12-17) keeps each question's words in its block's own
// `div.application-label`, apart from the field. Synthetic text; the recorded structure only.
describe("Lever's question blocks", () => {
  // An element with child elements, each pointing back at it.
  const node = (tag: string, cls: string, kids: FakeElement[], words = ""): FakeElement => {
    const n = Object.assign(el(tag, cls ? { class: cls } : {}), {
      children: kids,
      textContent: words,
    });
    for (const k of kids) k.parentElement = n;
    // Every element below it, as the browser's getElementsByTagName("*") gives them.
    const below = (e: FakeElement): FakeElement[] =>
      ((e as { children?: FakeElement[] }).children ?? []).flatMap((c) => [c, ...below(c)]);
    n.getElementsByTagName = () => below(n);
    return n;
  };
  const label = (words: string) => node("div", "application-label full-width", [], words);
  const field = (control: FakeElement) => node("div", "application-field", [control]);
  const radio = (name: string, option: string) => {
    const input = el(
      "input",
      { type: "radio", name, value: option, required: "" },
      { label: option },
    );
    node("label", "", [input], option);
    return input;
  };

  it("reads each question's words from its block's own label, without Lever's required mark", () => {
    const name = el(
      "input",
      { type: "text", name: "name", required: "" },
      { label: "Full name ✱ x" },
    );
    node("li", "application-question", [node("label", "", [label("Full name ✱"), field(name)])]);
    const why = el("textarea", { name: "cards[a][field0]", required: "" });
    node("li", "application-question custom-question", [
      node("div", "", [label("Why us? ✱"), field(why)]),
    ]);
    const yes = radio("cards[b][field0]", "Yes");
    const no = radio("cards[b][field0]", "No");
    const list = node("ul", "", [
      node("li", "", [yes.parentElement as FakeElement]),
      node("li", "", [no.parentElement as FakeElement]),
    ]);
    node("li", "application-question custom-question", [
      node("div", "", [label("Authorized to work? ✱"), node("div", "application-field", [list])]),
    ]);
    const result = read([[name, why, yes, no]]);
    expect(result.ok && result.page.fields.map((f) => [f.locator, f.label, f.options])).toEqual([
      ["name", "Full name", []],
      ["cards[a][field0]", "Why us?", []],
      ["cards[b][field0]", "Authorized to work?", ["Yes", "No"]],
    ]);
  });

  it("takes no question label from a block with two labels, or from a label outside a question block", () => {
    const two = el("textarea", { name: "two" }, { label: "Own words" });
    node("li", "application-question", [node("div", "", [label("One"), label("Two"), field(two)])]);
    const outside = el("textarea", { name: "outside" }, { label: "Its own label" });
    node("li", "something-else", [node("div", "", [label("Not Lever's"), field(outside)])]);
    const result = read([[two, outside]]);
    expect(result.ok && result.page.fields.map((f) => f.label)).toEqual([
      "Own words",
      "Its own label",
    ]);
  });

  it("gives no label, so nothing maps, when the block's label is hidden, it holds two controls, or the field's own label says otherwise", () => {
    const hiddenWords = el("textarea", { name: "hidden" });
    node("li", "application-question", [
      node("div", "", [
        node("div", "application-label hidden", [], "Are you 18?"),
        field(hiddenWords),
      ]),
    ]);
    const first = el("input", { type: "text", name: "first" });
    const second = el("input", { type: "text", name: "second" });
    node("li", "application-question", [
      node("div", "", [label("Authorized to work?"), field(first), field(second)]),
    ]);
    const other = el(
      "input",
      { type: "text", name: "other" },
      { label: "Have you been convicted?" },
    );
    node("li", "application-question", [node("label", "", [label("Are you 18?"), field(other)])]);
    const result = read([[hiddenWords, first, second, other]]);
    expect(result.ok && result.page.fields.map((f) => f.label)).toEqual([null, null, null, null]);
  });

  it("refuses a form whose optional box beside its hidden twin is already ticked", () => {
    const ticked = el(
      "input",
      { type: "checkbox", name: "consent[marketing]", checked: "" },
      { label: "Share my profile with partners", checked: true },
    );
    expect(
      read([
        [
          el("input", { name: "first" }, { label: "First name" }),
          el("input", { type: "hidden", name: "consent[marketing]" }),
          ticked,
        ],
      ]),
    ).toEqual({ ok: false, problem: "unreachable_field" });
  });

  it("keeps every list's choice limit below the reader's own bound, so a cut list never passes as whole", () => {
    expect(Math.max(genericOptionLimit("select"), genericOptionLimit("radio_group"))).toBeLessThan(
      GENERIC_COLLECT_LIMITS.options,
    );
  });

  it("leaves alone an optional box sharing its name with a hidden input, but refuses a required one", () => {
    const form = (required: boolean) => [
      el("input", { name: "first" }, { label: "First name" }),
      el("input", { type: "hidden", name: "consent[marketing]" }),
      el(
        "input",
        { type: "checkbox", name: "consent[marketing]", ...(required ? { required: "" } : {}) },
        { label: "Contact me about other jobs" },
      ),
    ];
    const optional = read([form(false)]);
    expect([optional.ok && optional.page.fields.map((f) => f.locator), read([form(true)])]).toEqual(
      [["first"], { ok: false, problem: "unreachable_field" }],
    );
  });

  it("says a list longer than any dropdown may hold has too many options, rather than refusing the whole answer", () => {
    const options: [string, string][] = [["", "Select..."]];
    // One past what the reader keeps: the page's own cut and the shape check agree.
    for (let i = 0; i <= GENERIC_COLLECT_LIMITS.options; i++)
      options.push([`u${i}`, `University ${i}`]);
    expect(
      read([[el("select", { name: "school", required: "" }, { options, label: "School" })]]),
    ).toEqual({
      ok: false,
      problem: "too_many_options",
    });
  });

  it("reads a dropdown of thousands of choices whole, in order (NS-496)", () => {
    const options: [string, string][] = [["", "Select..."]];
    for (let i = 0; i < 3302; i++) options.push([`u${i}`, `University ${i}`]);
    const answer = read([
      [el("select", { name: "school", required: "" }, { options, label: "School" })],
    ]);
    expect(answer.ok && answer.page.fields[0]?.options.length).toBe(3302);
    expect(answer.ok && answer.page.fields[0]?.options[3301]).toBe("University 3301");
  });

  it("still holds a radio group to 100 choices (NS-496)", () => {
    const radios = Array.from({ length: 101 }, (_, i) =>
      el("input", { type: "radio", name: "pick", value: `v${i}` }, { label: `Choice ${i}` }),
    );
    expect(read([radios])).toEqual({ ok: false, problem: "too_many_options" });
  });
});
