// Workday's account pages (NS-322 slice 2d, ADR-0039 item 2): its markers, an in-page reader and a
// check that the page shows exactly the view a step expects. Plain code, no model: the markers are
// Workday's own `data-automation-id`s, read from one public career site Paul approved recording on
// 2026-12-04 (`specs/NS-322/recorded-workday.md`), structure only. Field ids change on every load,
// so they are never markers. Nothing here presses or types: the run's account steps (slice 3) do,
// only on what `checkWorkdayView` answered.

// Workday shows account controls in a dialog or inline on the application page.
export const WORKDAY_MARKERS = {
  // Openers. The page's "Sign In" opens a choice; only email sign-in is ours (ACC-010: never a
  // third-party sign-in).
  openSignIn: "utilityButtonSignIn",
  signInWithEmail: "SignInWithEmailButton",
  forgotPassword: "forgotPasswordLink",
  createAccount: "createAccountLink",
  backToSignIn: "signInLink",
  // Fields.
  email: "email",
  password: "password",
  verifyPassword: "verifyPassword",
  consent: "createAccountCheckbox",
  notice: "richText",
  // The visible thing a person presses; the real `type=submit` button sits hidden behind it
  // (aria-hidden, tabindex -2), so NS-255's hidden_submit rule refuses pressing that one.
  press: "click_filter",
  // A field for robots only ("do not enter"): never filled, never a field of any view.
  honeypot: "beecatcher",
} as const;

export type WorkdayView = "sign_in" | "forgot_password" | "create_account";

type FieldKind = "text" | "password";
type ViewSpec = {
  fields: Record<string, FieldKind>;
  // The hidden submit that names this view.
  submit: string;
  consent: boolean;
};

const VIEWS: Record<WorkdayView, ViewSpec> = {
  sign_in: {
    fields: { email: "text", password: "password" },
    submit: "signInSubmitButton",
    consent: false,
  },
  forgot_password: { fields: { email: "text" }, submit: "resetPasswordButton", consent: false },
  create_account: {
    fields: { email: "text", password: "password", verifyPassword: "password" },
    submit: "createAccountSubmitButton",
    consent: true,
  },
};
const SUBMITS = new Set(Object.values(VIEWS).map((v) => v.submit));
// Roles a script gives an element that takes an answer.
const CONTROL_ROLES = new Set([
  "checkbox",
  "radio",
  "switch",
  "combobox",
  "listbox",
  "textbox",
  "searchbox",
  "spinbutton",
  "slider",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
]);

// One element of the dialog, as the reader reports it. Everything is checked again in Node.
export type ViewItem = {
  tag: string;
  type: string;
  marker: string;
  name: string;
  role: string;
  required: boolean;
  checked: boolean;
  // `contenteditable`: a box anyone can type into without being an input.
  editable: boolean;
  visible: boolean;
};

// What the reader answers: the dialog's elements, how many times each marker a step acts on
// appears in the WHOLE page (a copy outside the dialog could catch the password or the press), and
// how much sits inside the dialog's CAPTCHA slot or in a frame in the dialog (a challenge,
// ADR-0003; only the dialog's, since the career site's own analytics may use frames elsewhere).
export type ViewAnswer = {
  items: ViewItem[];
  pageCounts: Record<string, number>;
  challenge: number;
};

export const VIEW_LIMITS = { items: 200, text: 200 } as const;

// The markers a step may act on, counted across the page. Kept in step with the reader's own copy
// (it can capture nothing), which a test holds equal.
export const ACTED_ON = [
  "email",
  "password",
  "verifyPassword",
  "createAccountCheckbox",
  "click_filter",
] as const;

// Runs in the page (`page.evaluate`): self-contained, no imports, nothing captured. It reads only
// the one dialog; no dialog, or more than one, is null. Visibility is the browser's own
// `checkVisibility` (opacity and visibility included) where it has one, and the element's hiding
// attributes either way.
export function collectWorkdayView(root: WorkdayRoot): ViewAnswer | null {
  const modal = root.querySelectorAll('[role="dialog"]');
  const dialogs =
    modal.length === 0
      ? root.querySelectorAll(
          '[data-automation-id="applyFlowPage"] [data-automation-id="signInContent"]',
        )
      : modal;
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0] as WorkdayElement;
  const found = dialog.querySelectorAll(
    "input,select,textarea,button,iframe,[role],[contenteditable],[data-automation-id]",
  );
  const items: ViewItem[] = [];
  // One past the limit at most, so the check in Node refuses a page that large.
  for (let i = 0; i < found.length && i <= 200; i++) {
    const el = found[i] as WorkdayElement;
    const attr = (n: string) => (el.getAttribute(n) ?? "").slice(0, 200);
    const shown =
      typeof el.checkVisibility === "function"
        ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        : true;
    const hidden =
      el.hasAttribute("hidden") ||
      attr("aria-hidden") === "true" ||
      attr("type").toLowerCase() === "hidden" ||
      attr("style").replace(/\s/g, "").includes("display:none");
    // Workday draws the checkbox over an opacity-zero native input. Require
    // one visible associated consent label and a real, laid-out click target.
    const input = el as unknown as {
      labels?: ArrayLike<{ innerText: string; checkVisibility(options: object): boolean }>;
      getBoundingClientRect(): { width: number; height: number };
      checkVisibility(options: object): boolean;
    };
    const label = input.labels?.[0];
    const labelledConsent =
      modal.length === 0 &&
      attr("data-automation-id") === "createAccountCheckbox" &&
      attr("type") === "checkbox" &&
      input.labels?.length === 1 &&
      input.getBoundingClientRect().width > 0 &&
      input.getBoundingClientRect().height > 0 &&
      input.checkVisibility({ visibilityProperty: true }) &&
      label?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      // biome-ignore lint/performance/useDomNodeTextContent: visible consent label only.
      /^I (agree|consent) to the above[.]?$/i.test(label.innerText.trim());
    items.push({
      tag: el.tagName.toLowerCase().slice(0, 200),
      type: attr("type").toLowerCase(),
      marker: attr("data-automation-id"),
      name: attr("name"),
      role: attr("role"),
      required: el.hasAttribute("required") || attr("aria-required") === "true",
      checked: el.checked === true || attr("aria-checked") === "true",
      editable: el.hasAttribute("contenteditable") && attr("contenteditable") !== "false",
      visible: (shown || Boolean(labelledConsent)) && !hidden,
    });
  }
  const pageCounts: Record<string, number> = {};
  for (const m of [
    "email",
    "password",
    "verifyPassword",
    "createAccountCheckbox",
    "click_filter",
  ]) {
    pageCounts[m] = root.querySelectorAll(`[data-automation-id="${m}"]`).length;
  }
  // On inline forms Workday wraps its two ordinary submit controls in
  // noCaptchaWrapper. Exempt only this exact structure, never embedded widgets.
  const wrapped = dialog.querySelectorAll('[data-automation-id="noCaptchaWrapper"] *');
  const controls =
    modal.length === 0 &&
    wrapped.length === 4 &&
    Array.from(wrapped).every(
      (el, i) =>
        el.tagName === (i === 3 ? "BUTTON" : "DIV") &&
        !el.hasAttribute("contenteditable") &&
        !el.hasAttribute("data-sitekey") &&
        (i < 2
          ? !el.hasAttribute("role") && !el.hasAttribute("data-automation-id")
          : i === 2
            ? el.getAttribute("data-automation-id") === "click_filter"
            : ["signInSubmitButton", "createAccountSubmitButton"].includes(
                el.getAttribute("data-automation-id") ?? "",
              )),
    );
  const challenge = (controls ? 0 : wrapped.length) + dialog.querySelectorAll("iframe").length;
  return { items, pageCounts, challenge };
}

// The members the reader touches, so its test runs on a stand-in.
export type WorkdayRoot = { querySelectorAll(selector: string): ArrayLike<WorkdayElement> };
export type WorkdayElement = WorkdayRoot & {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  checked?: boolean;
  checkVisibility?: (options: { opacityProperty: boolean; visibilityProperty: boolean }) => boolean;
};

export type ViewCheck =
  | {
      ok: true;
      view: WorkdayView;
      // Marker per field the step fills, and the one to press. Never a value. A step acts only
      // inside the one dialog (`[role="dialog"] [data-automation-id="…"]`, exactly one match),
      // reading the view again right before it types or presses (NS-256).
      fields: Record<string, string>;
      press: string;
      consent: string | null;
      // Whether the site marks the agreement box required. ADR-0039 item 5 never ticks an optional
      // box; the recorded box shows no mark, so slice 3's consent step decides (Paul's call).
      consentRequired: boolean;
      // On sign-up, which `richText` in the dialog (0-based) is the notice: the one between the
      // last field and the agreement box, never the password rules above the fields.
      notice: number | null;
    }
  | { ok: false; problem: string };

// Checks the reader's answer (untrusted page output) against the view a step expects.
// `ticked`: the step itself just ticked the answered box (slice 3b), so it must now read ticked; a
// box ticked by anything else is still refused.
export function checkWorkdayView(
  answer: unknown,
  view: WorkdayView,
  options: { ticked?: boolean } = {},
): ViewCheck {
  const read = readAnswer(answer);
  if (read === null) return { ok: false, problem: "unreadable" };
  const { items, pageCounts, challenge } = read;
  if (challenge > 0) return { ok: false, problem: "challenge" };
  const spec = VIEWS[view];
  const byMarker = (m: string) => items.filter((i) => i.marker === m);
  // Every marker a step will act on appears once in the whole page, not only in the dialog.
  const onceInPage = (m: string) => pageCounts[m] === 1;
  const fields: Record<string, string> = {};
  for (const [marker, kind] of Object.entries(spec.fields)) {
    const found = byMarker(marker);
    if (found.length !== 1) return { ok: false, problem: `field_count:${marker}` };
    const f = found[0] as ViewItem;
    const typeOk = kind === "password" ? f.type === "password" : ["text", "email"].includes(f.type);
    if (f.tag !== "input" || !typeOk) return { ok: false, problem: `field_type:${marker}` };
    if (!f.visible) return { ok: false, problem: `field_hidden:${marker}` };
    if (!onceInPage(marker)) return { ok: false, problem: `page_count:${marker}` };
    fields[marker] = marker;
  }
  const presses = byMarker(WORKDAY_MARKERS.press);
  const p = presses[0];
  if (presses.length !== 1 || !p?.visible || p.role !== "button" || p.tag !== "div") {
    return { ok: false, problem: "press_target" };
  }
  if (!onceInPage(WORKDAY_MARKERS.press)) return { ok: false, problem: "page_count:click_filter" };
  // The view's own hidden submit, and no other view's, tells the views apart.
  const submits = items.filter((i) => SUBMITS.has(i.marker));
  const own = submits.filter((i) => i.marker === spec.submit);
  const o = own[0];
  if (own.length !== 1 || o?.tag !== "button" || o.type !== "submit" || o.visible) {
    return { ok: false, problem: "submit" };
  }
  if (submits.length !== 1) return { ok: false, problem: "mixed_view" };
  let consent: string | null = null;
  let consentRequired = false;
  let notice: number | null = null;
  if (spec.consent) {
    const boxes = byMarker(WORKDAY_MARKERS.consent);
    const box = boxes[0];
    if (boxes.length !== 1 || box?.type !== "checkbox" || !box.visible) {
      return { ok: false, problem: "consent" };
    }
    // Northstar ticks it itself, after deciding the notice: never one already ticked.
    if (box.checked !== (options.ticked === true)) {
      return { ok: false, problem: options.ticked ? "consent_unticked" : "consent_ticked" };
    }
    if (!onceInPage(WORKDAY_MARKERS.consent)) {
      return { ok: false, problem: "page_count:createAccountCheckbox" };
    }
    notice = noticeIndex(items);
    if (notice === null) return { ok: false, problem: "notice" };
    consent = WORKDAY_MARKERS.consent;
    consentRequired = box.required;
  }
  // Every other control: never one Northstar would have to fill or tick, shown or not, whether
  // a native one or one a script builds (a `role="checkbox"` div, an editable box).
  const known = new Set([...Object.keys(spec.fields), ...(consent ? [consent] : [])]);
  for (const i of items) {
    const native = ["input", "select", "textarea"].includes(i.tag);
    if (!native && !CONTROL_ROLES.has(i.role) && !i.editable) continue;
    if (known.has(i.marker) || i.marker === WORKDAY_MARKERS.honeypot) continue;
    if (i.tag === "input" && i.type === "hidden") continue;
    // A box or radio of any kind (a marketing box pre-ticked out of sight, ADR-0039 item 5).
    const choice =
      (i.tag === "input" && ["checkbox", "radio"].includes(i.type)) ||
      ["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio", "option"].includes(
        i.role,
      );
    if (choice) return { ok: false, problem: "unknown_choice" };
    if (i.required) return { ok: false, problem: "unknown_required" };
    if (i.visible) return { ok: false, problem: "unknown_control" };
  }
  return { ok: true, view, fields, press: WORKDAY_MARKERS.press, consent, consentRequired, notice };
}

// The notice: exactly one `richText` after the last password field and before the agreement box.
function noticeIndex(items: ViewItem[]): number | null {
  const last = items.findIndex((i) => i.marker === "verifyPassword");
  const box = items.findIndex((i) => i.marker === WORKDAY_MARKERS.consent);
  if (last < 0 || box < last) return null;
  let seen = 0;
  const between: number[] = [];
  items.forEach((item, at) => {
    if (item.marker !== WORKDAY_MARKERS.notice) return;
    if (at > last && at < box) between.push(seen);
    seen++;
  });
  return between.length === 1 ? (between[0] as number) : null;
}

// The openers inside the dialog. The page's own "Sign In" (`openSignIn`) sits outside any dialog,
// so slice 3 checks it with its own count before pressing it.
export type DialogOpener = "signInWithEmail" | "forgotPassword" | "createAccount" | "backToSignIn";

// An opener in the dialog: exactly one, shown, a button, and no challenge on screen.
export function findOpener(answer: unknown, opener: DialogOpener): boolean {
  const read = readAnswer(answer);
  if (read === null || read.challenge > 0) return false;
  const found = read.items.filter((i) => i.marker === WORKDAY_MARKERS[opener]);
  const f = found[0];
  return found.length === 1 && f?.visible === true && (f.tag === "button" || f.role === "button");
}

// The reader's answer, field by field, or null for anything else.
function readAnswer(answer: unknown): ViewAnswer | null {
  if (typeof answer !== "object" || answer === null) return null;
  const a = answer as Record<string, unknown>;
  const raw = a.items;
  if (!Array.isArray(raw) || raw.length > VIEW_LIMITS.items) return null;
  const count = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10_000 ? v : undefined;
  const challenge = count(a.challenge);
  if (challenge === undefined) return null;
  if (typeof a.pageCounts !== "object" || a.pageCounts === null) return null;
  const counts = a.pageCounts as Record<string, unknown>;
  const pageCounts: Record<string, number> = {};
  for (const m of ACTED_ON) {
    const n = count(counts[m]);
    if (n === undefined) return null;
    pageCounts[m] = n;
  }
  const items: ViewItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return null;
    const r = entry as Record<string, unknown>;
    const str = (v: unknown) =>
      typeof v === "string" && v.length <= VIEW_LIMITS.text ? v : undefined;
    const tag = str(r.tag);
    const type = str(r.type);
    const marker = str(r.marker);
    const name = str(r.name);
    const role = str(r.role);
    if ([tag, type, marker, name, role].includes(undefined)) return null;
    const flags = [r.required, r.checked, r.editable, r.visible];
    if (flags.some((f) => typeof f !== "boolean")) return null;
    items.push({
      tag: tag as string,
      type: type as string,
      marker: marker as string,
      name: name as string,
      role: role as string,
      required: r.required as boolean,
      checked: r.checked as boolean,
      editable: r.editable as boolean,
      visible: r.visible as boolean,
    });
  }
  return { items, pageCounts, challenge };
}
