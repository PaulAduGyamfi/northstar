// Workday's account pages (NS-322 slice 2d, ADR-0039 item 2): its markers, an in-page reader and a
// check that the page shows exactly the view a step expects. Plain code, no model: the markers are
// Workday's own `data-automation-id`s, read from one public career site Paul approved recording on
// 2026-12-04 (`specs/NS-322/recorded-workday.md`), structure only. Field ids change on every load,
// so they are never markers. Nothing here presses or types: the run's account steps (slice 3) do,
// only on what `checkWorkdayView` answered.

// Every account view opens in one `role="dialog"` on the career site's own URL.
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

// One element of the dialog, as the reader reports it. Everything is checked again in Node.
export type ViewItem = {
  tag: string;
  type: string;
  marker: string;
  name: string;
  role: string;
  required: boolean;
  visible: boolean;
};

export const VIEW_LIMITS = { items: 200, text: 200 } as const;

// Runs in the page (`page.evaluate`): self-contained, no imports, nothing captured. It reads only
// the one dialog; no dialog, or more than one, is null. Visibility is the browser's own
// `checkVisibility` where it has one, and the element's hiding attributes either way.
export function collectWorkdayView(root: {
  querySelectorAll(selector: string): ArrayLike<WorkdayElement>;
}): ViewItem[] | null {
  const dialogs = root.querySelectorAll('[role="dialog"]');
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0] as WorkdayElement;
  const found = dialog.querySelectorAll(
    'input,select,textarea,button,[role="button"],[data-automation-id]',
  );
  const items: ViewItem[] = [];
  // One past the limit at most, so the check in Node refuses a page that large.
  for (let i = 0; i < found.length && i <= 200; i++) {
    const el = found[i] as WorkdayElement;
    const attr = (n: string) => (el.getAttribute(n) ?? "").slice(0, 200);
    const shown = typeof el.checkVisibility === "function" ? el.checkVisibility() : true;
    const hidden =
      el.hasAttribute("hidden") ||
      attr("aria-hidden") === "true" ||
      attr("type").toLowerCase() === "hidden" ||
      attr("style").replace(/\s/g, "").includes("display:none");
    items.push({
      tag: el.tagName.toLowerCase().slice(0, 200),
      type: attr("type").toLowerCase(),
      marker: attr("data-automation-id"),
      name: attr("name"),
      role: attr("role"),
      required: el.hasAttribute("required") || attr("aria-required") === "true",
      visible: shown && !hidden,
    });
  }
  return items;
}

// The members the reader touches, so its test runs on a stand-in.
export type WorkdayElement = {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  checkVisibility?: () => boolean;
  querySelectorAll(selector: string): ArrayLike<WorkdayElement>;
};

export type ViewCheck =
  | {
      ok: true;
      view: WorkdayView;
      // Marker per field the step fills, and the one to press. Never a value.
      fields: Record<string, string>;
      press: string;
      consent: string | null;
    }
  | { ok: false; problem: string };

// Checks the reader's answer (untrusted page output) against the view a step expects.
export function checkWorkdayView(answer: unknown, view: WorkdayView): ViewCheck {
  const items = readItems(answer);
  if (items === null) return { ok: false, problem: "unreadable" };
  const spec = VIEWS[view];
  const byMarker = (m: string) => items.filter((i) => i.marker === m);
  const fields: Record<string, string> = {};
  for (const [marker, kind] of Object.entries(spec.fields)) {
    const found = byMarker(marker);
    if (found.length !== 1) return { ok: false, problem: `field_count:${marker}` };
    const f = found[0] as ViewItem;
    const typeOk = kind === "password" ? f.type === "password" : ["text", "email"].includes(f.type);
    if (f.tag !== "input" || !typeOk) return { ok: false, problem: `field_type:${marker}` };
    if (!f.visible) return { ok: false, problem: `field_hidden:${marker}` };
    fields[marker] = marker;
  }
  const presses = byMarker(WORKDAY_MARKERS.press);
  if (presses.length !== 1 || !presses[0]?.visible || presses[0].role !== "button") {
    return { ok: false, problem: "press_target" };
  }
  // The view's own hidden submit, and no other view's, tells the views apart.
  const submits = items.filter((i) => SUBMITS.has(i.marker));
  const own = submits.filter((i) => i.marker === spec.submit);
  if (own.length !== 1 || own[0]?.tag !== "button" || own[0].type !== "submit") {
    return { ok: false, problem: "submit" };
  }
  if (submits.length !== 1) return { ok: false, problem: "mixed_view" };
  let consent: string | null = null;
  if (spec.consent) {
    const boxes = byMarker(WORKDAY_MARKERS.consent);
    if (boxes.length !== 1 || boxes[0]?.type !== "checkbox" || !boxes[0].visible) {
      return { ok: false, problem: "consent" };
    }
    if (byMarker(WORKDAY_MARKERS.notice).length === 0) return { ok: false, problem: "notice" };
    consent = WORKDAY_MARKERS.consent;
  }
  // Every other control: never one Northstar would have to fill or tick.
  const known = new Set([...Object.keys(spec.fields), ...(consent ? [consent] : [])]);
  for (const i of items) {
    if (!["input", "select", "textarea"].includes(i.tag)) continue;
    if (known.has(i.marker) || i.marker === WORKDAY_MARKERS.honeypot) continue;
    if (i.tag === "input" && i.type === "hidden") continue;
    if (i.required) return { ok: false, problem: "unknown_required" };
    if (i.visible) return { ok: false, problem: "unknown_control" };
  }
  return { ok: true, view, fields, press: WORKDAY_MARKERS.press, consent };
}

// An opener in the dialog (email sign-in, forgot password, create account): exactly one, shown.
export function findOpener(answer: unknown, marker: string): boolean {
  const items = readItems(answer);
  if (items === null) return false;
  const found = items.filter((i) => i.marker === marker);
  return found.length === 1 && found[0]?.visible === true;
}

// The reader's answer, field by field, or null for anything else.
function readItems(answer: unknown): ViewItem[] | null {
  if (!Array.isArray(answer) || answer.length > VIEW_LIMITS.items) return null;
  const items: ViewItem[] = [];
  for (const raw of answer) {
    if (typeof raw !== "object" || raw === null) return null;
    const r = raw as Record<string, unknown>;
    const str = (v: unknown) =>
      typeof v === "string" && v.length <= VIEW_LIMITS.text ? v : undefined;
    const tag = str(r.tag);
    const type = str(r.type);
    const marker = str(r.marker);
    const name = str(r.name);
    const role = str(r.role);
    if ([tag, type, marker, name, role].includes(undefined)) return null;
    if (typeof r.required !== "boolean" || typeof r.visible !== "boolean") return null;
    items.push({
      tag: tag as string,
      type: type as string,
      marker: marker as string,
      name: name as string,
      role: role as string,
      required: r.required,
      visible: r.visible,
    });
  }
  return items;
}
