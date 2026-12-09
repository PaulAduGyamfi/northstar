import { ACTED_ON, type ViewAnswer, type ViewItem } from "../workday.js";

// RECORDED Workday account views (NS-322 slice 2d), from one public career site rendered once in
// headless Chromium on 2026-12-04, with Paul's approval: every non-GET request aborted, nothing
// typed, and only the in-page buttons that open each view pressed (`specs/NS-322/recorded-workday.md`).
// Only structure is kept: each element's tag, type, `data-automation-id`, name, role, required
// flag and whether it showed. No company, notice text, link or label words. The per-load ids
// (`input-12`, a uuid name) are left out: they change every render and are never markers.

const item = (
  tag: string,
  marker: string,
  extra: Partial<Omit<ViewItem, "tag" | "marker">> = {},
): ViewItem => ({
  tag,
  marker,
  type: extra.type ?? "",
  name: extra.name ?? "",
  role: extra.role ?? "",
  required: extra.required ?? false,
  checked: extra.checked ?? false,
  editable: extra.editable ?? false,
  visible: extra.visible ?? true,
});

// The reader's whole answer for a view: on the recorded page each acted-on marker appeared only
// in the dialog, and nothing sat in the CAPTCHA slot.
export const answerOf = (items: ViewItem[], extra: Partial<ViewAnswer> = {}): ViewAnswer => ({
  items,
  pageCounts: Object.fromEntries(
    ACTED_ON.map((m) => [m, items.filter((i) => i.marker === m).length]),
  ),
  challenge: 0,
  ...extra,
});

// Around every view: the dialog's close button, its picture, and the robots-only field.
const frame = (): ViewItem[] => [
  item("button", "", { type: "button" }),
  item("div", "signInContent"),
  item("div", "auth_form_img_container"),
  item("img", "auth_form_img"),
];
const honeypot = (): ViewItem => item("input", "beecatcher", { type: "text", name: "website" });
const press = (): ViewItem => item("div", "click_filter", { role: "button" });
const hiddenSubmit = (marker: string): ViewItem =>
  item("button", marker, { type: "submit", visible: false });

// "Sign In" opened: a choice of Google, LinkedIn or email.
export const SIGN_IN_CHOICE = (): ViewItem[] => [
  ...frame(),
  item("button", "GoogleSignInButton", { type: "button" }),
  item("button", "LinkedInSignInButton", { type: "button" }),
  item("button", "SignInWithEmailButton"),
];

export const SIGN_IN = (): ViewItem[] => [
  ...frame(),
  item("form", "signInFormo"),
  item("div", "formField-email"),
  item("input", "email", { type: "text", required: true }),
  item("div", "formField-password"),
  item("input", "password", { type: "password", required: true }),
  item("div", "noCaptchaWrapper"),
  press(),
  hiddenSubmit("signInSubmitButton"),
  item("button", "createAccountLink"),
  item("button", "forgotPasswordLink"),
  honeypot(),
];

export const FORGOT_PASSWORD = (): ViewItem[] => [
  ...frame(),
  item("form", "signInFormo"),
  item("div", "formField-email"),
  item("input", "email", { type: "text", required: true }),
  item("div", "noCaptchaWrapper"),
  press(),
  hiddenSubmit("resetPasswordButton"),
  item("button", "signInLink"),
  item("button", "createAccountLink"),
  honeypot(),
];

export const CREATE_ACCOUNT = (): ViewItem[] => [
  ...frame(),
  item("div", "passwordRulesList"),
  item("div", "richText"),
  item("form", "signInFormo"),
  item("div", "formField-email"),
  item("input", "email", { type: "text", required: true }),
  item("div", "formField-password"),
  item("input", "password", { type: "password", required: true }),
  item("div", "formField-verifyPassword"),
  item("input", "verifyPassword", { type: "password", required: true }),
  // The notice block (its links go to the company's own terms and privacy pages).
  item("div", "richText", { visible: false }),
  item("button", "createAccountExpandButton", { type: "button" }),
  item("div", "formField-"),
  item("input", "createAccountCheckbox", { type: "checkbox" }),
  item("div", "noCaptchaWrapper"),
  press(),
  hiddenSubmit("createAccountSubmitButton"),
  item("button", "signInLink"),
  item("button", "forgotPasswordLink"),
  honeypot(),
];
