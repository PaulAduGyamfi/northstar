import { describe, expect, it } from "vitest";
import {
  answerOf,
  CREATE_ACCOUNT,
  FORGOT_PASSWORD,
  SIGN_IN,
  SIGN_IN_CHOICE,
} from "./test/workday-recorded.js";
import {
  ACTED_ON,
  checkWorkdayView,
  collectWorkdayView,
  findOpener,
  type ViewAnswer,
  type ViewItem,
  type WorkdayElement,
  type WorkdayView,
} from "./workday.js";

// Changes one recorded element, found by its marker.
const change = (items: ViewItem[], marker: string, patch: Partial<ViewItem>): ViewItem[] =>
  items.map((i) => (i.marker === marker ? { ...i, ...patch } : i));
const plain = (tag: string, extra: Partial<ViewItem> = {}): ViewItem => ({
  tag,
  type: "",
  marker: "",
  name: "",
  role: "",
  required: false,
  checked: false,
  editable: false,
  visible: true,
  ...extra,
});
// Checks a list of items as the reader's whole answer.
const check = (items: ViewItem[], view: WorkdayView, extra: Partial<ViewAnswer> = {}) =>
  checkWorkdayView(answerOf(items, extra), view);
const refused = (problem: string) => ({ ok: false, problem });

describe("checkWorkdayView on the recorded views", () => {
  it("recognizes each recorded view by its own markers, never naming the robots-only field", () => {
    expect([
      check(SIGN_IN(), "sign_in"),
      check(FORGOT_PASSWORD(), "forgot_password"),
      check(CREATE_ACCOUNT(), "create_account"),
    ]).toEqual([
      {
        ok: true,
        view: "sign_in",
        fields: { email: "email", password: "password" },
        press: "click_filter",
        consent: null,
        consentRequired: false,
        notice: null,
      },
      {
        ok: true,
        view: "forgot_password",
        fields: { email: "email" },
        press: "click_filter",
        consent: null,
        consentRequired: false,
        notice: null,
      },
      {
        ok: true,
        view: "create_account",
        fields: { email: "email", password: "password", verifyPassword: "verifyPassword" },
        press: "click_filter",
        consent: "createAccountCheckbox",
        // The recorded box shows no required mark: slice 3's consent step decides.
        consentRequired: false,
        // The second richText in the dialog: the notice, never the password rules (the first).
        notice: 1,
      },
    ]);
  });

  it("never takes one view for another", () => {
    expect([
      check(SIGN_IN(), "create_account"),
      check(SIGN_IN(), "forgot_password"),
      check(FORGOT_PASSWORD(), "sign_in"),
      check(CREATE_ACCOUNT(), "sign_in"),
      check(SIGN_IN_CHOICE(), "sign_in"),
    ]).toEqual([
      refused("field_count:verifyPassword"),
      refused("submit"),
      refused("field_count:password"),
      refused("submit"),
      refused("field_count:email"),
    ]);
  });

  it("passes on whether the site marks the agreement box required", () => {
    const required = change(CREATE_ACCOUNT(), "createAccountCheckbox", { required: true });
    expect(check(required, "create_account")).toMatchObject({ ok: true, consentRequired: true });
  });
});

describe("checkWorkdayView refuses a page that isn't what was recorded", () => {
  it("refuses a doubled, mistyped, wrongly tagged or hidden field", () => {
    const doubled = [...SIGN_IN(), plain("input", { type: "text", marker: "email" })];
    expect([
      check(doubled, "sign_in"),
      check(change(SIGN_IN(), "password", { type: "text" }), "sign_in"),
      check(change(SIGN_IN(), "email", { tag: "textarea" }), "sign_in"),
      check(change(SIGN_IN(), "email", { visible: false }), "sign_in"),
    ]).toEqual([
      refused("field_count:email"),
      refused("field_type:password"),
      refused("field_type:email"),
      refused("field_hidden:email"),
    ]);
  });

  it("takes an email field typed as email as well as text", () => {
    expect(check(change(SIGN_IN(), "email", { type: "email" }), "sign_in").ok).toBe(true);
  });

  it("refuses a marker that appears again outside the dialog", () => {
    const counts = (m: string) => ({
      pageCounts: { ...answerOf(CREATE_ACCOUNT()).pageCounts, [m]: 2 },
    });
    expect(ACTED_ON.map((m) => check(CREATE_ACCOUNT(), "create_account", counts(m)))).toEqual(
      ACTED_ON.map((m) => refused(`page_count:${m}`)),
    );
  });

  it("refuses a second, hidden, unmarked or link-like press target", () => {
    const second = [...SIGN_IN(), plain("div", { marker: "click_filter", role: "button" })];
    expect([
      check(second, "sign_in"),
      check(change(SIGN_IN(), "click_filter", { visible: false }), "sign_in"),
      check(change(SIGN_IN(), "click_filter", { role: "" }), "sign_in"),
      check(change(SIGN_IN(), "click_filter", { tag: "a" }), "sign_in"),
    ]).toEqual(Array.from({ length: 4 }, () => refused("press_target")));
  });

  it("refuses a view whose own submit is missing, shown or not a submit, or that carries two", () => {
    const mixed = [
      ...FORGOT_PASSWORD(),
      plain("button", { type: "submit", marker: "signInSubmitButton", visible: false }),
    ];
    expect([
      check(change(SIGN_IN(), "signInSubmitButton", { visible: true }), "sign_in"),
      check(change(SIGN_IN(), "signInSubmitButton", { type: "button" }), "sign_in"),
      check(mixed, "forgot_password"),
    ]).toEqual([refused("submit"), refused("submit"), refused("mixed_view")]);
  });

  it("refuses a page with anything in its CAPTCHA slot or a frame in the dialog", () => {
    expect(check(SIGN_IN(), "sign_in", { challenge: 1 })).toEqual(refused("challenge"));
  });

  it("refuses any other control Northstar would have to fill, native or built by a script", () => {
    const extra = (i: ViewItem) => check([...SIGN_IN(), i], "sign_in");
    expect([
      extra(plain("input", { type: "text", marker: "phone" })),
      extra(plain("select", { marker: "country", required: true, visible: false })),
      extra(plain("div", { role: "combobox" })),
      extra(plain("div", { role: "textbox", visible: false, required: true })),
      extra(plain("div", { editable: true })),
    ]).toEqual([
      refused("unknown_control"),
      refused("unknown_required"),
      refused("unknown_control"),
      refused("unknown_required"),
      refused("unknown_control"),
    ]);
  });

  it("refuses any other box or radio, shown or hidden, native or built by a script", () => {
    const extra = (i: ViewItem) => check([...CREATE_ACCOUNT(), i], "create_account");
    expect([
      extra(plain("input", { type: "checkbox", visible: false, checked: true })),
      extra(plain("input", { type: "radio", visible: false })),
      extra(plain("div", { role: "checkbox", checked: true })),
      extra(plain("button", { role: "switch" })),
      extra(plain("div", { role: "menuitemcheckbox", visible: false })),
      extra(plain("div", { role: "option", visible: false })),
    ]).toEqual(Array.from({ length: 6 }, () => refused("unknown_choice")));
  });

  it("lets a hidden input or an unmarked hidden text box pass, never filling it", () => {
    const extra = [
      ...SIGN_IN(),
      plain("input", { type: "hidden", name: "token", visible: false }),
      plain("input", { type: "text", visible: false }),
    ];
    expect(check(extra, "sign_in").ok).toBe(true);
  });

  it("refuses a sign-up page whose agreement box is doubled, missing, hidden or already ticked", () => {
    const twoBoxes = [
      ...CREATE_ACCOUNT(),
      plain("input", { type: "checkbox", marker: "createAccountCheckbox" }),
    ];
    const box = "createAccountCheckbox";
    expect([
      check(twoBoxes, "create_account"),
      check(
        CREATE_ACCOUNT().filter((i) => i.marker !== box),
        "create_account",
      ),
      check(change(CREATE_ACCOUNT(), box, { visible: false }), "create_account"),
      check(change(CREATE_ACCOUNT(), box, { type: "radio" }), "create_account"),
      check(change(CREATE_ACCOUNT(), box, { checked: true }), "create_account"),
    ]).toEqual([
      refused("consent"),
      refused("consent"),
      refused("consent"),
      refused("consent"),
      refused("consent_ticked"),
    ]);
  });

  it("refuses a sign-up page without its notice, even with the password rules still there", () => {
    // Drops only the notice (the richText between the fields and the box), keeping the rules.
    const items = CREATE_ACCOUNT();
    const notice = items.findIndex((i, at) => i.marker === "richText" && at > 10);
    const noNotice = items.filter((_, at) => at !== notice);
    const twoNotices = [
      ...items.slice(0, notice),
      plain("div", { marker: "richText" }),
      ...items.slice(notice),
    ];
    expect([check(noNotice, "create_account"), check(twoNotices, "create_account")]).toEqual([
      refused("notice"),
      refused("notice"),
    ]);
  });

  it("reads anything but the reader's own shape as unreadable", () => {
    const many = Array.from({ length: 201 }, () => plain("div"));
    const ok = answerOf(SIGN_IN());
    const bad = (patch: Record<string, unknown>) =>
      checkWorkdayView({ ...ok, ...patch }, "sign_in");
    expect([
      checkWorkdayView(null, "sign_in"),
      checkWorkdayView(SIGN_IN(), "sign_in"),
      check(many, "sign_in"),
      check([{ ...plain("input"), tag: 7 } as unknown as ViewItem], "sign_in"),
      check([{ ...plain("input"), visible: "yes" } as unknown as ViewItem], "sign_in"),
      check([plain("input", { marker: "x".repeat(201) })], "sign_in"),
      bad({ challenge: -1 }),
      bad({ pageCounts: { ...ok.pageCounts, email: 1.5 } }),
      bad({ pageCounts: {} }),
    ]).toEqual(Array.from({ length: 9 }, () => refused("unreadable")));
  });
});

describe("findOpener", () => {
  it("finds a dialog opener only when exactly one button shows and no challenge is on screen", () => {
    const choice = SIGN_IN_CHOICE();
    const marker = "SignInWithEmailButton";
    expect([
      findOpener(answerOf(choice), "signInWithEmail"),
      findOpener(answerOf(SIGN_IN()), "forgotPassword"),
      findOpener(answerOf(CREATE_ACCOUNT()), "backToSignIn"),
      findOpener(answerOf(change(choice, marker, { visible: false })), "signInWithEmail"),
      findOpener(answerOf(change(choice, marker, { tag: "a" })), "signInWithEmail"),
      findOpener(answerOf([...choice, ...choice]), "signInWithEmail"),
      findOpener(answerOf(choice, { challenge: 1 }), "signInWithEmail"),
      findOpener("not an answer", "forgotPassword"),
    ]).toEqual([true, true, true, false, false, false, false, false]);
  });
});

// A stand-in element: attributes, its matches per selector, and optionally the browser's own
// visibility check (which must be asked about opacity and visibility too).
const node = (
  tag: string,
  attrs: Record<string, string>,
  options: {
    shown?: boolean;
    checked?: boolean;
    select?: Record<string, WorkdayElement[]>;
  } = {},
): WorkdayElement => ({
  tagName: tag.toUpperCase(),
  getAttribute: (n) => attrs[n] ?? null,
  hasAttribute: (n) => n in attrs,
  ...(options.checked === undefined ? {} : { checked: options.checked }),
  ...(options.shown === undefined
    ? {}
    : {
        checkVisibility: (o: { opacityProperty: boolean; visibilityProperty: boolean }) =>
          o.opacityProperty && o.visibilityProperty ? (options.shown as boolean) : true,
      }),
  // Selectors the reader never asks for answer nothing, so a changed selector fails a test.
  querySelectorAll: (selector) => options.select?.[selector] ?? [],
});
const ELEMENTS =
  "input,select,textarea,button,iframe,[role],[contenteditable],[data-automation-id]";
// Runs the reader from its own source, as `page.evaluate` would: nothing it captured comes along.
const isolated = new Function("root", `return (${collectWorkdayView.toString()})(root);`) as (
  root: WorkdayElement,
) => ViewAnswer | null;
const pageWith = (dialogs: WorkdayElement[], select: Record<string, WorkdayElement[]> = {}) =>
  node("html", {}, { select: { '[role="dialog"]': dialogs, ...select } });

describe("collectWorkdayView", () => {
  it("reads nothing unless exactly one dialog is open", () => {
    const dialog = node("div", { role: "dialog" });
    expect([isolated(pageWith([])), isolated(pageWith([dialog, dialog]))]).toEqual([null, null]);
  });

  it("reports each element's marker, type, state and whether it shows", () => {
    const el = (tag: string, attrs: Record<string, string>, shown = true, checked?: boolean) =>
      node(tag, attrs, { shown, ...(checked === undefined ? {} : { checked }) });
    const dialog = node(
      "div",
      { role: "dialog" },
      {
        select: {
          [ELEMENTS]: [
            el("INPUT", { "data-automation-id": "email", type: "TEXT", "aria-required": "true" }),
            el("input", { "data-automation-id": "password", type: "password", required: "" }),
            el("button", { "data-automation-id": "signInSubmitButton", "aria-hidden": "true" }),
            el("div", { "data-automation-id": "x", style: "display: none" }),
            el("div", { hidden: "" }),
            el("input", { name: "token", type: "hidden" }),
            el("div", { "data-automation-id": "click_filter", role: "button" }, false),
            el("input", { type: "checkbox" }, true, true),
            el("div", { role: "checkbox", "aria-checked": "true" }),
            el("div", { contenteditable: "" }),
            el("div", { contenteditable: "false" }),
          ],
          '[data-automation-id="noCaptchaWrapper"] *': [el("div", {})],
          iframe: [el("iframe", {})],
        },
      },
    );
    const outside = el("input", { "data-automation-id": "email" });
    const answer = isolated(
      pageWith([dialog], {
        '[data-automation-id="email"]': [outside, outside],
        // A frame elsewhere on the page (the site's own analytics) is no challenge.
        iframe: [el("iframe", {}), el("iframe", {})],
      }),
    );
    expect(answer).toEqual({
      items: [
        { ...plain("input"), type: "text", marker: "email", required: true },
        { ...plain("input"), type: "password", marker: "password", required: true },
        { ...plain("button"), marker: "signInSubmitButton", visible: false },
        { ...plain("div"), marker: "x", visible: false },
        { ...plain("div"), visible: false },
        { ...plain("input"), type: "hidden", name: "token", visible: false },
        { ...plain("div"), marker: "click_filter", role: "button", visible: false },
        { ...plain("input"), type: "checkbox", checked: true },
        { ...plain("div"), role: "checkbox", checked: true },
        { ...plain("div"), editable: true },
        plain("div"),
      ],
      pageCounts: {
        email: 2,
        password: 0,
        verifyPassword: 0,
        createAccountCheckbox: 0,
        click_filter: 0,
      },
      challenge: 2,
    });
  });

  it("counts every marker a step acts on, the same list the checker reads", () => {
    const answer = isolated(pageWith([node("div", { role: "dialog" })]));
    expect(Object.keys(answer?.pageCounts ?? {})).toEqual([...ACTED_ON]);
  });

  it("stops one past the limit, so a page that large reads as unreadable", () => {
    const many = Array.from({ length: 300 }, () => node("div", { "data-automation-id": "x" }));
    const dialog = node("div", { role: "dialog" }, { select: { [ELEMENTS]: many } });
    const answer = isolated(pageWith([dialog]));
    expect([answer?.items.length, checkWorkdayView(answer, "sign_in")]).toEqual([
      201,
      refused("unreadable"),
    ]);
  });
});

describe("checkWorkdayView after the step ticked the box itself", () => {
  it("accepts the answered box ticked only when asked to, and refuses it unticked then", () => {
    const ticked = CREATE_ACCOUNT().map((i) =>
      i.marker === "createAccountCheckbox" ? { ...i, checked: true } : i,
    );
    expect([
      checkWorkdayView(answerOf(ticked), "create_account", { ticked: true }).ok,
      checkWorkdayView(answerOf(ticked), "create_account"),
      checkWorkdayView(answerOf(CREATE_ACCOUNT()), "create_account", { ticked: true }),
    ]).toEqual([
      true,
      { ok: false, problem: "consent_ticked" },
      { ok: false, problem: "consent_unticked" },
    ]);
  });
});
