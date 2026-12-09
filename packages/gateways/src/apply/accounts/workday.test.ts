import { describe, expect, it } from "vitest";
import {
  CREATE_ACCOUNT,
  FORGOT_PASSWORD,
  SIGN_IN,
  SIGN_IN_CHOICE,
} from "./test/workday-recorded.js";
import {
  checkWorkdayView,
  collectWorkdayView,
  findOpener,
  type ViewItem,
  WORKDAY_MARKERS,
  type WorkdayElement,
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
  visible: true,
  ...extra,
});

describe("checkWorkdayView on the recorded views", () => {
  it("recognizes each recorded view by its own markers, never naming the robots-only field", () => {
    expect([
      checkWorkdayView(SIGN_IN(), "sign_in"),
      checkWorkdayView(FORGOT_PASSWORD(), "forgot_password"),
      checkWorkdayView(CREATE_ACCOUNT(), "create_account"),
    ]).toEqual([
      {
        ok: true,
        view: "sign_in",
        fields: { email: "email", password: "password" },
        press: "click_filter",
        consent: null,
      },
      {
        ok: true,
        view: "forgot_password",
        fields: { email: "email" },
        press: "click_filter",
        consent: null,
      },
      {
        ok: true,
        view: "create_account",
        fields: { email: "email", password: "password", verifyPassword: "verifyPassword" },
        press: "click_filter",
        consent: "createAccountCheckbox",
      },
    ]);
  });

  it("never takes one view for another", () => {
    expect([
      checkWorkdayView(SIGN_IN(), "create_account"),
      checkWorkdayView(SIGN_IN(), "forgot_password"),
      checkWorkdayView(FORGOT_PASSWORD(), "sign_in"),
      checkWorkdayView(CREATE_ACCOUNT(), "sign_in"),
      checkWorkdayView(SIGN_IN_CHOICE(), "sign_in"),
    ]).toEqual([
      { ok: false, problem: "field_count:verifyPassword" },
      { ok: false, problem: "submit" },
      { ok: false, problem: "field_count:password" },
      { ok: false, problem: "submit" },
      { ok: false, problem: "field_count:email" },
    ]);
  });
});

describe("checkWorkdayView refuses a page that isn't what was recorded", () => {
  it("refuses a doubled, mistyped or hidden field", () => {
    const doubled = [...SIGN_IN(), plain("input", { type: "text", marker: "email" })];
    expect([
      checkWorkdayView(doubled, "sign_in"),
      checkWorkdayView(change(SIGN_IN(), "password", { type: "text" }), "sign_in"),
      checkWorkdayView(change(SIGN_IN(), "email", { visible: false }), "sign_in"),
    ]).toEqual([
      { ok: false, problem: "field_count:email" },
      { ok: false, problem: "field_type:password" },
      { ok: false, problem: "field_hidden:email" },
    ]);
  });

  it("refuses a second, hidden or unmarked press target", () => {
    const second = [...SIGN_IN(), plain("div", { marker: "click_filter", role: "button" })];
    expect([
      checkWorkdayView(second, "sign_in"),
      checkWorkdayView(change(SIGN_IN(), "click_filter", { visible: false }), "sign_in"),
      checkWorkdayView(change(SIGN_IN(), "click_filter", { role: "" }), "sign_in"),
    ]).toEqual([
      { ok: false, problem: "press_target" },
      { ok: false, problem: "press_target" },
      { ok: false, problem: "press_target" },
    ]);
  });

  it("refuses a page carrying two views' submits", () => {
    const mixed = [
      ...FORGOT_PASSWORD(),
      plain("button", { type: "submit", marker: "signInSubmitButton", visible: false }),
    ];
    expect(checkWorkdayView(mixed, "forgot_password")).toEqual({
      ok: false,
      problem: "mixed_view",
    });
  });

  it("refuses any other control Northstar would have to fill", () => {
    const visible = [...SIGN_IN(), plain("input", { type: "text", marker: "phone" })];
    const required = [
      ...SIGN_IN(),
      plain("select", { marker: "country", required: true, visible: false }),
    ];
    expect([checkWorkdayView(visible, "sign_in"), checkWorkdayView(required, "sign_in")]).toEqual([
      { ok: false, problem: "unknown_control" },
      { ok: false, problem: "unknown_required" },
    ]);
  });

  it("lets a hidden input or an unmarked hidden control pass, never filling it", () => {
    const extra = [
      ...SIGN_IN(),
      plain("input", { type: "hidden", name: "token", visible: false }),
      plain("input", { type: "text", visible: false }),
    ];
    expect(checkWorkdayView(extra, "sign_in").ok).toBe(true);
  });

  it("refuses a sign-up page without its one agreement box or its notice", () => {
    const twoBoxes = [
      ...CREATE_ACCOUNT(),
      plain("input", { type: "checkbox", marker: "createAccountCheckbox" }),
    ];
    const noNotice = CREATE_ACCOUNT().filter((i) => i.marker !== "richText");
    expect([
      checkWorkdayView(twoBoxes, "create_account"),
      checkWorkdayView(
        CREATE_ACCOUNT().filter((i) => i.marker !== "createAccountCheckbox"),
        "create_account",
      ),
      checkWorkdayView(noNotice, "create_account"),
    ]).toEqual([
      { ok: false, problem: "consent" },
      { ok: false, problem: "consent" },
      { ok: false, problem: "notice" },
    ]);
  });

  it("reads anything but the reader's own shape as unreadable", () => {
    const many = Array.from({ length: 201 }, () => plain("div"));
    expect([
      checkWorkdayView(null, "sign_in"),
      checkWorkdayView(many, "sign_in"),
      checkWorkdayView([{ ...plain("input"), tag: 7 }], "sign_in"),
      checkWorkdayView([{ ...plain("input"), visible: "yes" }], "sign_in"),
      checkWorkdayView([{ ...plain("input"), marker: "x".repeat(201) }], "sign_in"),
    ]).toEqual(Array.from({ length: 5 }, () => ({ ok: false, problem: "unreadable" })));
  });
});

describe("findOpener", () => {
  it("finds an opener only when exactly one shows", () => {
    const hidden = change(SIGN_IN_CHOICE(), WORKDAY_MARKERS.signInWithEmail, { visible: false });
    expect([
      findOpener(SIGN_IN_CHOICE(), WORKDAY_MARKERS.signInWithEmail),
      findOpener(SIGN_IN(), WORKDAY_MARKERS.forgotPassword),
      findOpener(CREATE_ACCOUNT(), WORKDAY_MARKERS.forgotPassword),
      findOpener(hidden, WORKDAY_MARKERS.signInWithEmail),
      findOpener([...SIGN_IN(), ...SIGN_IN()], WORKDAY_MARKERS.forgotPassword),
      findOpener("not a list", WORKDAY_MARKERS.forgotPassword),
    ]).toEqual([true, true, true, false, false, false]);
  });
});

// A stand-in element: attributes, and optionally the browser's own visibility check.
const node = (
  tag: string,
  attrs: Record<string, string>,
  shown?: boolean,
  children: WorkdayElement[] = [],
): WorkdayElement => ({
  tagName: tag.toUpperCase(),
  getAttribute: (n) => attrs[n] ?? null,
  hasAttribute: (n) => n in attrs,
  ...(shown === undefined ? {} : { checkVisibility: () => shown }),
  querySelectorAll: () => children,
});
// Runs the reader from its own source, as `page.evaluate` would: nothing it captured comes along.
const isolated = new Function("root", `return (${collectWorkdayView.toString()})(root);`) as (
  root: WorkdayElement,
) => ViewItem[] | null;
const page = (dialogs: WorkdayElement[]) => node("html", {}, true, dialogs);

describe("collectWorkdayView", () => {
  it("reads nothing unless exactly one dialog is open", () => {
    const dialog = node("div", { role: "dialog" }, true, []);
    expect([isolated(page([])), isolated(page([dialog, dialog]))]).toEqual([null, null]);
  });

  it("reports each element's marker, type, requirement and whether it shows", () => {
    const dialog = node("div", { role: "dialog" }, true, [
      node("INPUT", { "data-automation-id": "email", type: "TEXT", "aria-required": "true" }, true),
      node("input", { "data-automation-id": "password", type: "password", required: "" }, true),
      node("button", { "data-automation-id": "signInSubmitButton", "aria-hidden": "true" }, true),
      node("div", { "data-automation-id": "x", style: "display: none" }, true),
      node("input", { name: "token", type: "hidden" }, true),
      node("div", { "data-automation-id": "click_filter", role: "button" }, false),
    ]);
    expect(isolated(page([dialog]))).toEqual([
      { ...plain("input"), type: "text", marker: "email", required: true },
      { ...plain("input"), type: "password", marker: "password", required: true },
      { ...plain("button"), marker: "signInSubmitButton", visible: false },
      { ...plain("div"), marker: "x", visible: false },
      { ...plain("input"), type: "hidden", name: "token", visible: false },
      { ...plain("div"), marker: "click_filter", role: "button", visible: false },
    ]);
  });

  it("stops one past the limit, so a page that large reads as unreadable", () => {
    const dialog = node(
      "div",
      { role: "dialog" },
      true,
      Array.from({ length: 300 }, () => node("div", { "data-automation-id": "x" }, true)),
    );
    const items = isolated(page([dialog]));
    expect([items?.length, checkWorkdayView(items, "sign_in")]).toEqual([
      201,
      { ok: false, problem: "unreadable" },
    ]);
  });
});
