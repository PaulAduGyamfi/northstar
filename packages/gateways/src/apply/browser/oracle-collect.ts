import { isDisguisedLabel, oracleTenantOf } from "@northstar/domain";

// Oracle Recruiting Cloud's apply pages (NS-391 slice 3a): an in-page reader and a check in Node
// that the page shows exactly one of the views the 2026-12-10 recording shows
// (`specs/NS-391/recorded-oracle.md`). Plain code, no model and no caller yet: the steps that type
// and press (slices 3b and 3c) act only on what `checkOracleView` answered.
//
// The app is Oracle JET with Knockout, so its markers are classes, `name`s, a few stable ids and
// `data-qa`s. Ids end in a running index (`firstName-39`), so a field is found by its `name`.
// Anything the reader can't place (a control of a shape the recording doesn't show, a block it
// doesn't know) is counted, and any count refuses the whole view: never a field left out of what
// Paul approves.

export const ORACLE = {
  // The email step.
  emailName: "primary-email",
  honeypotName: "honey-pot",
  termsId: "legal-disclaimer-checkbox",
  termsLink: "legal-disclaimer-link",
  cancelQa: "emailVerificationCancelButton",
  // The code step.
  pinForm: "pin-code-verification",
  pinInput: "pin-code-input__input",
  // The form's sections.
  contentForm: "apply-flow__content-form",
  block: "apply-flow-block--",
  combobox: "cx-select-input",
  pill: "cx-select-pill-section",
  questionGroup: "input-row--radiogroup",
  nextQa: "applyFlowPaginationNextButton",
  submit: "apply-flow-pagination__submit-button",
  paginationButton: "apply-flow-pagination__button",
} as const;

// The 6 one-digit boxes of the code step.
export const ORACLE_PIN_LENGTH = 6;
// The phone input has no name (only `aria-label="Phone Number"`): its own locator.
export const ORACLE_PHONE_LOCATOR = "phone";

// The section blocks the recording shows. `profile-import` is never read: it fills the form from
// a parse Northstar can't check. The tile blocks hold saved items with Edit, Delete and Add
// buttons only, no field of their own.
export const ORACLE_BLOCKS = [
  "profile-import",
  "file-upload",
  "personal-information-basic",
  "personal-information-address-v2",
  "tile-profile-items",
  "unique-tile-profile-items",
  "skill",
  "disqualification-questions",
  "diversity",
  "veteran",
  "apply-flow-e-signature",
] as const;
export type OracleBlock = (typeof ORACLE_BLOCKS)[number];

export const ORACLE_FIELD_KINDS = [
  "text",
  "file",
  "combobox",
  // Address Line 1: a combobox whose suggestions come from another host, so it is typed and its
  // suggestions left alone (the recording).
  "suggest",
  // The title's pill buttons (`button[role=radio]`), not native radios.
  "pills",
  // An employer's Yes/No question: hidden radios, each clicked on its visible label.
  "yes_no",
  "checkbox",
] as const;
export type OracleFieldKind = (typeof ORACLE_FIELD_KINDS)[number];

// One answerable field as the reader reports it. `options` are a choice's shown words (pills and
// Yes/No labels); a combobox's list isn't open while the page is read, so it has none.
export type OracleField = {
  block: OracleBlock;
  locator: string;
  kind: OracleFieldKind;
  required: boolean;
  label: string | null;
  options: string[];
  maxLength: number | null;
  // Whether the page already holds an answer here (a value typed, a choice picked, a file
  // chosen): Oracle keeps a returning applicant's answers, which Paul never approved.
  filled: boolean;
};

// The reader's raw answer. Everything is checked again in Node (`checkOracleView`).
export type OracleCollected = {
  forms: number;
  emailForms: number;
  pinForms: number;
  contentForms: number;
  // Shown buttons: Next (the email step's submit, or a section's `data-qa` one), Submit, and the
  // code step's submit.
  next: number;
  submit: number;
  verify: number;
  emails: number;
  honeypots: { count: number; shown: number };
  terms: { count: number; required: number };
  pins: number;
  blocks: string[];
  fields: {
    block: string;
    locator: string;
    kind: string;
    required: boolean;
    label: string;
    options: string[];
    maxLength: number | null;
    filled: boolean;
  }[];
  // Tile blocks holding saved items (any button but their Add): kept from an earlier application.
  savedItems: number;
  // Shown answerable controls the reader couldn't place.
  unknown: number;
  // The answer passed the reader's own size budget: the view is refused.
  truncated: boolean;
};

type OracleElement = {
  tagName: string;
  // The words the browser shows; absent only in a stand-in DOM.
  innerText?: string;
  classList: ArrayLike<string>;
  textContent: string | null;
  parentElement: OracleElement | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selector: string): OracleElement | null;
  querySelectorAll(selector: string): ArrayLike<OracleElement>;
  closest(selector: string): OracleElement | null;
  getClientRects(): ArrayLike<unknown>;
  // A control's state, read only to see whether the page already answered it.
  value?: unknown;
  checked?: unknown;
  files?: { length: number } | null;
  getBoundingClientRect?(): { left: number; top: number; right: number; bottom: number };
};
type OracleDocument = {
  querySelectorAll(selector: string): ArrayLike<OracleElement>;
  getElementById(id: string): OracleElement | null;
};

// Self-contained: it runs inside the page (`page.evaluate`), so it uses nothing from outside its
// own body (a test runs it from its own source).
export function collectOracleView(_arg: null, d?: OracleDocument): OracleCollected {
  const root = d ?? (globalThis as unknown as { document: OracleDocument }).document;
  const LIMIT = 1000;
  const MAX_FIELDS = 300;
  // One more than the check allows, so a page past a limit is refused, never read on.
  const MAX_BLOCKS = 51;
  const MAX_OPTIONS = 51;
  // All the words the answer may carry: a hostile page can't make the worker take megabytes.
  const BUDGET = 500_000;
  let spent = 0;
  const all = (from: { querySelectorAll(s: string): ArrayLike<OracleElement> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  // The words the browser shows (`innerText`), never `textContent`, which keeps hidden text a
  // page could use to mislabel a field (NS-395's rule). A stand-in DOM has only `textContent`.
  const words = (e: OracleElement | null | undefined): string => {
    // biome-ignore lint/performance/useDomNodeTextContent: the words a person sees, never hidden text (NS-395).
    const text = (e?.innerText ?? e?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, LIMIT);
    spent += text.length;
    return text;
  };
  const has = (e: OracleElement | null | undefined, c: string): boolean =>
    !!e && Array.from(e.classList).includes(c);
  const tag = (e: OracleElement): string => e.tagName.toLowerCase();
  // A button with no type is a submit button, as the browser reads it.
  const type = (e: OracleElement): string =>
    (e.getAttribute("type") ?? (tag(e) === "button" ? "submit" : "text")).toLowerCase();
  const view = globalThis as unknown as {
    getComputedStyle?: (el: unknown) => { visibility: string; opacity: string; display: string };
  };
  // Drawn where a person can see it: laid out with a size, not pushed off the page's top or
  // left, visible, and neither it nor any element above it see-through (opacity isn't inherited,
  // so each ancestor is asked).
  const drawn = (e: OracleElement): boolean => {
    if (e.getClientRects().length === 0) return false;
    const box = e.getBoundingClientRect?.();
    if (
      box &&
      (box.right <= 0 || box.bottom <= 0 || box.right - box.left < 1 || box.bottom - box.top < 1)
    ) {
      return false;
    }
    const own = view.getComputedStyle?.(e);
    if (own && own.visibility !== "visible") return false;
    for (let at: OracleElement | null = e; at !== null; at = at.parentElement) {
      const computed = view.getComputedStyle?.(at);
      if (computed && (computed.opacity === "0" || computed.display === "none")) return false;
    }
    return true;
  };
  const marked = (e: OracleElement): boolean =>
    e.hasAttribute("hidden") || e.getAttribute("aria-hidden") === "true";
  // Shown: drawn and not marked hidden. Drawn but marked hidden (`aria-hidden`, or a `hidden`
  // attribute CSS overrides) is neither: the reader can't tell what a person sees.
  const shown = (e: OracleElement): boolean => drawn(e) && !marked(e);
  const byId = (id: string | null): OracleElement | null =>
    id === null || id === "" ? null : root.getElementById(id);
  // Every `label[for]` by its target, gathered once. A control with several labels has none the
  // reader can trust (a page could put a hidden one first): "several".
  const labelsByFor = new Map<string, OracleElement[]>();
  for (const l of all(root, "label[for]")) {
    const f = l.getAttribute("for") ?? "";
    labelsByFor.set(f, [...(labelsByFor.get(f) ?? []), l]);
  }
  const labelFor = (e: OracleElement): OracleElement | null | "several" => {
    const id = e.getAttribute("id");
    if (id === null || id === "") return null;
    const found = labelsByFor.get(id) ?? [];
    return found.length > 1 ? "several" : (found[0] ?? null);
  };
  // The one shown label a hidden native box or radio is clicked on, or null.
  const shownLabel = (e: OracleElement): OracleElement | null => {
    const l = labelFor(e);
    return l !== null && l !== "several" && shown(l) ? l : null;
  };
  const requiredMark = (l: OracleElement | null): boolean =>
    !!l && Array.from(l.classList).some((c) => c.endsWith("--required"));
  const isRequired = (e: OracleElement, label: OracleElement | null): boolean =>
    e.getAttribute("aria-required") === "true" || e.hasAttribute("required") || requiredMark(label);
  const maxLength = (e: OracleElement): number | null => {
    const n = Number(e.getAttribute("maxlength") ?? Number.NaN);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const blockOf = (e: OracleElement): string => {
    const b = e.closest("[class*='apply-flow-block--']");
    const kind = b
      ? Array.from(b.classList).find((c) => c.startsWith("apply-flow-block--"))
      : undefined;
    return kind === undefined ? "" : kind.slice("apply-flow-block--".length);
  };

  const forms = all(root, "form");
  const emailForms = forms.filter((f) =>
    all(f, "[name]").some((e) => e.getAttribute("name") === "primary-email"),
  );
  const answer: OracleCollected = {
    forms: forms.length,
    emailForms: emailForms.length,
    pinForms: all(root, "form.pin-code-verification").length,
    contentForms: all(root, "form.apply-flow__content-form").length,
    next: 0,
    submit: 0,
    verify: 0,
    emails: 0,
    honeypots: { count: 0, shown: 0 },
    terms: { count: 0, required: 0 },
    pins: 0,
    blocks: [],
    fields: [],
    savedItems: 0,
    unknown: 0,
    truncated: false,
  };
  const ANSWERABLE =
    "input, select, textarea, button, [role='combobox'], [role='radio'], [role='checkbox'], [role='textbox'], [contenteditable]";
  // An action button (`type=button`, no role) takes no answer: Edit, Remove, Add, the combobox's
  // reset and toggle, Show More.
  const isAction = (e: OracleElement): boolean =>
    tag(e) === "button" &&
    type(e) === "button" &&
    (e.getAttribute("role") ?? "") === "" &&
    // A section's Next and Submit are `type=button` too: they are counted, never passed over.
    e.getAttribute("data-qa") !== "applyFlowPaginationNextButton" &&
    !has(e, "apply-flow-pagination__submit-button");
  // A control the reader can't place. One that isn't drawn and isn't required can't take or
  // need an answer, so it is passed over; anything else refuses the view.
  const cannotPlace = (e: OracleElement): void => {
    if (drawn(e) || isRequired(e, null)) answer.unknown++;
  };
  const add = (field: OracleCollected["fields"][number]): void => {
    if (answer.fields.length < MAX_FIELDS) answer.fields.push(field);
    else answer.unknown++;
  };

  for (const form of forms) {
    const emailForm = emailForms.includes(form);
    const pinForm = has(form, "pin-code-verification");
    const contentForm = has(form, "apply-flow__content-form");
    // A pill group or Yes/No question already reported.
    const groups = new Set<OracleElement>();
    for (const e of all(form, ANSWERABLE)) {
      const t = tag(e);
      const ty = type(e);
      const name = e.getAttribute("name") ?? "";
      if (t === "input" && ty === "hidden") continue;
      // The robots-only field, in any form: never a field, and any view showing it is refused.
      if (t === "input" && name === "honey-pot") {
        answer.honeypots.count++;
        if (drawn(e) && !marked(e)) answer.honeypots.shown++;
        continue;
      }
      if (isAction(e)) {
        if (drawn(e) && marked(e)) answer.unknown++;
        continue;
      }
      // Drawn but marked hidden: what a person sees is unclear. Hidden native boxes and radios
      // are the exception: they are clicked on their shown labels.
      if (drawn(e) && marked(e) && !(t === "input" && (ty === "checkbox" || ty === "radio"))) {
        answer.unknown++;
        continue;
      }
      const isShown = shown(e);
      if (emailForm && !pinForm && !contentForm) {
        if (t === "input" && name === "primary-email" && ty === "email" && isShown) {
          answer.emails++;
        } else if (
          t === "input" &&
          ty === "checkbox" &&
          e.getAttribute("id") === "legal-disclaimer-checkbox"
        ) {
          answer.terms.count++;
          if (e.hasAttribute("required") && shownLabel(e) !== null) answer.terms.required++;
        } else if (
          t === "button" &&
          ty === "submit" &&
          has(e, "apply-flow-pagination__button") &&
          isShown
        ) {
          answer.next++;
        } else {
          cannotPlace(e);
        }
        continue;
      }
      if (pinForm) {
        if (t === "input" && has(e, "pin-code-input__input") && isShown) answer.pins++;
        else if (t === "button" && ty === "submit" && isShown) answer.verify++;
        else cannotPlace(e);
        continue;
      }
      if (!contentForm) {
        cannotPlace(e);
        continue;
      }
      const block = blockOf(e);
      // The profile import fills the form from a parse Northstar can't check: never used. Only
      // its own file input, hidden behind its button, is passed over; anything else refuses.
      if (block === "profile-import") {
        if (!(t === "input" && ty === "file" && !isRequired(e, null))) cannotPlace(e);
        continue;
      }
      if (t === "button" && e.getAttribute("data-qa") === "applyFlowPaginationNextButton") {
        if (isShown) answer.next++;
        else cannotPlace(e);
        continue;
      }
      if (t === "button" && has(e, "apply-flow-pagination__submit-button")) {
        if (isShown) answer.submit++;
        else cannotPlace(e);
        continue;
      }
      // A pill group: every `button[role=radio]` of one `ul[role=radiogroup]`, named by its label.
      if (t === "button" && e.getAttribute("role") === "radio") {
        const group = e.closest("[role='radiogroup']");
        if (group === null || !has(e, "cx-select-pill-section")) {
          cannotPlace(e);
          continue;
        }
        if (groups.has(group)) continue;
        groups.add(group);
        const label = (group.getAttribute("aria-label") ?? "").slice(0, LIMIT);
        const pills = all(group, "button[role='radio']");
        // Every pill shown: Paul is never offered a choice the page doesn't show.
        if (pills.length > MAX_OPTIONS || pills.some((b) => !shown(b))) {
          answer.unknown++;
          continue;
        }
        add({
          block,
          locator: `pills:${label}`,
          kind: "pills",
          required: isRequired(group, null),
          label,
          options: pills.map((b) => words(b)),
          maxLength: null,
          // A pill the site picked: `aria-checked`, or the recorded `--selected` class.
          filled: pills.some(
            (b) =>
              b.getAttribute("aria-checked") === "true" ||
              Array.from(b.classList).some((c) => c.endsWith("--selected")),
          ),
        });
        continue;
      }
      // A Yes/No question: hidden radios of one name in a `div[role=radiogroup]`, each with its
      // one shown label, and the group labelled by its question, shown and in this form.
      if (t === "input" && ty === "radio") {
        const group = e.closest(".input-row--radiogroup[role='radiogroup']");
        if (group === null || name === "") {
          answer.unknown++;
          continue;
        }
        if (groups.has(group)) continue;
        groups.add(group);
        const radios = all(group, "input[type='radio']");
        const labels = radios.map((r) => shownLabel(r));
        const question = byId(group.getAttribute("aria-labelledby"));
        if (
          radios.length > MAX_OPTIONS ||
          !radios.every((r) => r.getAttribute("name") === name) ||
          labels.some((l) => l === null) ||
          question === null ||
          !shown(question) ||
          question.closest("form") !== form
        ) {
          answer.unknown++;
          continue;
        }
        add({
          block,
          locator: name,
          kind: "yes_no",
          required: isRequired(group, null) || radios.some((r) => r.hasAttribute("required")),
          label: words(question),
          options: labels.map((l) => words(l)),
          maxLength: null,
          filled: radios.some((r) => r.checked === true),
        });
        continue;
      }
      const found = labelFor(e);
      // Several labels, or one the page hides: the field's words can't be trusted.
      if (found === "several" || (found !== null && !shown(found))) {
        answer.unknown++;
        continue;
      }
      const labelText = words(found) || (e.getAttribute("aria-label") ?? "").slice(0, LIMIT);
      const field = (locator: string, kind: string, max: number | null = null): void =>
        add({
          block,
          locator,
          kind,
          required: isRequired(e, found),
          label: labelText,
          options: [],
          maxLength: max,
          filled:
            e.checked === true ||
            (typeof e.value === "string" && e.value !== "") ||
            (e.files?.length ?? 0) > 0,
        });
      // A hidden native box, clicked on its one shown label.
      if (t === "input" && ty === "checkbox") {
        const by = name || (e.getAttribute("id") ?? "");
        if (by === "" || (!isShown && shownLabel(e) === null)) cannotPlace(e);
        else field(by, "checkbox");
        continue;
      }
      // A file input is often hidden behind its button: named, it is a field either way.
      if (t === "input" && ty === "file") {
        if (name === "") cannotPlace(e);
        else field(name, "file");
        continue;
      }
      if (!isShown) {
        cannotPlace(e);
        continue;
      }
      if (t === "input" && e.getAttribute("role") === "combobox") {
        if (!has(e, "cx-select-input") || name === "" || !e.getAttribute("aria-controls")) {
          answer.unknown++;
        } else if (has(e, "cx-select-input--auto-suggest")) {
          // Address Line 1: its suggestions come from another host, so it is typed, never picked.
          field(name, "suggest", maxLength(e));
        } else {
          field(name, "combobox");
        }
        continue;
      }
      if (
        t === "input" &&
        ["text", "email", "tel", "url"].includes(ty) &&
        (e.getAttribute("role") ?? "") === ""
      ) {
        // The address the code went to is shown disabled: never a field, never edited.
        if (e.hasAttribute("disabled")) continue;
        // The phone input is the one text box with no name: only in the contact block, as `tel`.
        const locator =
          name !== ""
            ? name
            : ty === "tel" && block === "personal-information-basic"
              ? "phone"
              : "";
        if (locator === "") answer.unknown++;
        else field(locator, "text", maxLength(e));
        continue;
      }
      answer.unknown++;
    }
    if (contentForm) {
      for (const b of all(form, "[class*='apply-flow-block--']")) {
        if (answer.blocks.length >= MAX_BLOCKS) break;
        const kind = Array.from(b.classList).find((c) => c.startsWith("apply-flow-block--"));
        if (kind !== undefined)
          answer.blocks.push(kind.slice("apply-flow-block--".length).slice(0, 100));
        // A tile block with any button but its Add holds saved items (each tile's Edit and
        // Delete): what the site kept from an earlier application, never approved in this one.
        if (
          kind !== undefined &&
          /tile-profile-items$|--skill$/.test(kind) &&
          all(b, "button").some((x) => !(x.getAttribute("data-qa") ?? "").startsWith("add"))
        ) {
          answer.savedItems++;
        }
      }
    }
  }
  answer.truncated = spent > BUDGET;
  return answer;
}

// What `checkOracleView` answers.
export type OracleView =
  | { view: "email" }
  | { view: "code" }
  // A section with its own Next (`last: false`), or the last one, with Submit.
  | {
      view: "section";
      last: boolean;
      blocks: OracleBlock[];
      fields: OracleField[];
      // Tile blocks holding items the site kept from an earlier application.
      savedItems: number;
    };
export const ORACLE_VIEW_PROBLEMS = [
  "not_oracle",
  "bad_answer",
  "too_large",
  "no_view",
  "several_views",
  "unknown_control",
  "unknown_block",
  "honeypot_shown",
  "terms",
  "pins",
  "buttons",
  "duplicate_field",
  "field_kind",
  "label",
  "options",
] as const;
export type OracleViewProblem = (typeof ORACLE_VIEW_PROBLEMS)[number];
export type OracleViewCheck =
  | ({ ok: true } & OracleView)
  | { ok: false; problem: OracleViewProblem };

// At most this many fields, options per field and characters per label or option.
export const ORACLE_VIEW_LIMITS = { fields: 300, options: 50, chars: 200, blocks: 50 } as const;

// Text the page shows that holds a control or invisible formatting character can't be shown to
// Paul as it is: such a label reads as none, and an option refuses the view.
const HIDDEN = /[\p{Cc}\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]|\u034F|[\uFE00-\uFE0F]/u;
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
const isText = (s: unknown, max = 1000): s is string => typeof s === "string" && s.length <= max;
const BLOCKS: ReadonlySet<string> = new Set(ORACLE_BLOCKS);
const KINDS: ReadonlySet<string> = new Set(ORACLE_FIELD_KINDS);
// A locator: printable ASCII, as the general filler's; a pill group's carries its label instead.
const LOCATOR = /^[\x21-\x7E]{1,300}$/;

function fail(problem: OracleViewProblem): OracleViewCheck {
  return { ok: false, problem };
}

// Checks the reader's answer, from an untrusted page, and says which view it is. `pageUrl` must
// be an Oracle Candidate Experience page (`oracleTenantOf`).
export function checkOracleView(value: unknown, pageUrl: string): OracleViewCheck {
  if (oracleTenantOf(pageUrl) === null) return fail("not_oracle");
  if (typeof value !== "object" || value === null) return fail("bad_answer");
  const a = value as Partial<OracleCollected>;
  const counts = [
    a.forms,
    a.emailForms,
    a.pinForms,
    a.contentForms,
    a.next,
    a.submit,
    a.verify,
    a.emails,
    a.pins,
    a.unknown,
    a.savedItems,
  ];
  if (!counts.every(isCount)) return fail("bad_answer");
  const h = a.honeypots;
  const t = a.terms;
  if (
    !h ||
    !isCount(h.count) ||
    !isCount(h.shown) ||
    !t ||
    !isCount(t.count) ||
    !isCount(t.required)
  ) {
    return fail("bad_answer");
  }
  if (!Array.isArray(a.blocks) || !Array.isArray(a.fields)) return fail("bad_answer");
  if (a.truncated !== false) return fail("too_large");
  if (a.blocks.length > ORACLE_VIEW_LIMITS.blocks || a.fields.length > ORACLE_VIEW_LIMITS.fields) {
    return fail("too_large");
  }
  const views = [a.emailForms, a.pinForms, a.contentForms].filter((n) => (n as number) > 0).length;
  if (views === 0) return fail("no_view");
  if (views > 1 || (a.forms as number) !== 1) return fail("several_views");
  if ((a.unknown as number) > 0) return fail("unknown_control");
  // The robots-only field shown in any view: never one to fill, and never a page to act on.
  if (h.shown > 0) return fail("honeypot_shown");

  if ((a.emailForms as number) === 1) {
    if (t.count !== 1 || t.required !== 1) return fail("terms");
    if (a.emails !== 1 || a.next !== 1 || a.submit !== 0 || a.verify !== 0 || a.fields.length > 0) {
      return fail("buttons");
    }
    return { ok: true, view: "email" };
  }
  if ((a.pinForms as number) === 1) {
    if (a.pins !== ORACLE_PIN_LENGTH) return fail("pins");
    if (a.verify !== 1 || a.next !== 0 || a.submit !== 0 || a.emails !== 0) return fail("buttons");
    return { ok: true, view: "code" };
  }
  // A section: exactly one of Next and Submit.
  if ((a.next as number) + (a.submit as number) !== 1 || a.verify !== 0 || a.emails !== 0)
    return fail("buttons");
  if (!a.blocks.every((b) => typeof b === "string" && BLOCKS.has(b))) return fail("unknown_block");
  const fields: OracleField[] = [];
  const seen = new Set<string>();
  for (const raw of a.fields as unknown[]) {
    const f = raw as OracleCollected["fields"][number];
    if (typeof f !== "object" || f === null || !Array.isArray(f.options)) return fail("bad_answer");
    if (!isText(f.block, 100) || !BLOCKS.has(f.block)) return fail("unknown_block");
    if (!isText(f.kind, 20) || !KINDS.has(f.kind)) return fail("field_kind");
    if (
      !isText(f.locator, 500) ||
      typeof f.required !== "boolean" ||
      typeof f.filled !== "boolean" ||
      !isText(f.label)
    ) {
      return fail("bad_answer");
    }
    if (f.maxLength !== null && !(isCount(f.maxLength) && f.maxLength > 0))
      return fail("bad_answer");
    if (!LOCATOR.test(f.locator) || HIDDEN.test(f.locator)) return fail("label");
    if (seen.has(f.locator)) return fail("duplicate_field");
    seen.add(f.locator);
    const choice = f.kind === "pills" || f.kind === "yes_no";
    if (f.options.length > ORACLE_VIEW_LIMITS.options) return fail("too_large");
    const options = f.options as unknown[];
    if (
      !options.every(
        (o) =>
          isText(o, ORACLE_VIEW_LIMITS.chars) &&
          o !== "" &&
          !HIDDEN.test(o) &&
          !isDisguisedLabel(o),
      )
    ) {
      return fail("options");
    }
    // A choice must show its options, each once; a Yes/No question is exactly "Yes" then "No".
    if (choice && (options.length < 2 || new Set(options).size !== options.length))
      return fail("options");
    if (
      f.kind === "yes_no" &&
      (options[0] !== "Yes" || options[1] !== "No" || options.length !== 2)
    ) {
      return fail("options");
    }
    if (!choice && options.length > 0) return fail("options");
    const label = f.label.trim();
    fields.push({
      block: f.block as OracleBlock,
      locator: f.locator,
      kind: f.kind as OracleFieldKind,
      required: f.required,
      label:
        label === "" ||
        label.length > ORACLE_VIEW_LIMITS.chars ||
        HIDDEN.test(label) ||
        isDisguisedLabel(label)
          ? null
          : label,
      options: options as string[],
      maxLength: f.maxLength,
      filled: f.filled,
    });
  }
  return {
    ok: true,
    view: "section",
    last: a.submit === 1,
    blocks: a.blocks as OracleBlock[],
    fields,
    savedItems: a.savedItems as number,
  };
}
