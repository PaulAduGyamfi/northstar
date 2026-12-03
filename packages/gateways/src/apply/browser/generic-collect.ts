import {
  GenericFormPage,
  isDisguisedLabel,
  MAX_GENERIC_FIELDS,
  MAX_GENERIC_OPTIONS,
  MAX_LABEL_CHARS,
} from "@northstar/domain";
import type { DomDocument, DomElement } from "./collect.js";

// Reading a page for the general form filler (NS-316 slice 7a, ADR-0034 item 2).
// `collectGenericPage` runs INSIDE the page, like `collectPage`: one self-contained function with
// no imports or outside helpers, written against the stand-in DOM so its tests run in Node. It
// reports every form's visible answerable controls with their labels, options and limits; the
// page's text is the employer's, untrusted, and only ever hashed and shown. `checkGenericCollected`
// is plain code in Node over what it returns: it holds the answer to an exact shape and limits and
// turns the largest form into a `GenericFormPage`. Challenge signals, submit buttons and comboboxes
// stay `collectPage`'s, so `challengeOf` and `formProblem` decide them for both drivers.

declare const document: DomDocument;

// One control as the page shows it. `locator` is its name, else its id, else its place in the
// form (`@<index>` into the form's elements), so the driver can find it again.
export type GenericRawControl = {
  locator: string;
  kind: string;
  required: boolean;
  label: string;
  options: string[];
  maxLength: number | null;
};
export type GenericRawForm = {
  // The form's own `action` and `method` attributes, as written (null when absent).
  action: string | null;
  method: string | null;
  controls: GenericRawControl[];
  // Answerable controls the filler can't name or fill: a radio or checkbox with no name, a
  // multi-select, an input of a kind it doesn't type into.
  unreachable: number;
};
export type GenericCollected = { forms: GenericRawForm[] };

// Runs in the page. `doc` is only for tests: in the browser it is undefined and `document` is used.
export function collectGenericPage(_arg: null, doc?: DomDocument): GenericCollected {
  const d = doc ?? document;
  // Whitespace collapsed and cut to the transfer limit: the page can't send a huge string back.
  const clean = (s: string | null | undefined): string =>
    (s ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  const hiddenClasses = [" hidden ", " visually-hidden ", " sr-only ", " d-none "];
  const isHidden = (el: DomElement): boolean => {
    const classes = ` ${clean(el.getAttribute("class")).toLowerCase()} `;
    const style = clean(el.getAttribute("style")).toLowerCase().replace(/\s/g, "");
    return (
      el.hasAttribute("hidden") ||
      el.getAttribute("aria-hidden") === "true" ||
      hiddenClasses.some((c) => classes.includes(c)) ||
      style.includes("display:none") ||
      style.includes("visibility:hidden")
    );
  };
  // A locator must be one plain selector input: printable ASCII, at most 300 characters.
  const usable = (s: string | null): s is string => s !== null && /^[\x21-\x7E]{1,300}$/.test(s);
  // A control's own label, in ADR-0034's order: its <label>, aria-label, aria-labelledby, then
  // its placeholder.
  const labelOf = (el: DomElement): string => {
    const own = el.labels && el.labels.length > 0 ? clean(el.labels[0]?.textContent) : "";
    if (own) return own;
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const by = clean(el.getAttribute("aria-labelledby"));
    if (by && d.getElementById) {
      const parts: string[] = [];
      for (const id of by.split(" ")) {
        const target = d.getElementById(id);
        if (target) parts.push(clean(target.textContent));
      }
      const joined = clean(parts.join(" "));
      if (joined) return joined;
    }
    return clean(el.getAttribute("placeholder"));
  };
  // A radio or checkbox group's label: aria-label or aria-labelledby on its first member, else the
  // legend of the fieldset around it.
  const groupLabelOf = (el: DomElement): string => {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const by = clean(el.getAttribute("aria-labelledby"));
    if (by && d.getElementById) {
      const target = d.getElementById(by.split(" ")[0] ?? "");
      if (target) return clean(target.textContent);
    }
    let up = el.parentElement ?? null;
    for (let depth = 0; up && depth < 10; depth++) {
      if (up.tagName.toLowerCase() === "fieldset") {
        const legend = up.getElementsByTagName?.("legend")[0];
        return legend ? clean(legend.textContent) : "";
      }
      up = up.parentElement ?? null;
    }
    return "";
  };
  const TEXT_TYPES = ["", "text", "email", "tel", "url", "number", "date"];
  const forms: GenericRawForm[] = [];
  for (let f = 0; f < d.forms.length; f++) {
    const form = d.forms[f];
    if (!form) continue;
    const controls: GenericRawControl[] = [];
    // Radio and checkbox groups by name, in the order their first member appears.
    const groups: Record<string, GenericRawControl> = {};
    let unreachable = 0;
    for (let i = 0; i < form.elements.length; i++) {
      const el = form.elements[i];
      if (!el) continue;
      const tag = el.tagName.toLowerCase();
      const type = clean(el.getAttribute("type")).toLowerCase();
      // Comboboxes are collectPage's to refuse; buttons and hidden inputs hold no answer.
      if (el.getAttribute("role") === "combobox") continue;
      if (tag !== "input" && tag !== "select" && tag !== "textarea") continue;
      if (tag === "input" && ["hidden", "submit", "button", "reset", "image"].includes(type)) {
        continue;
      }
      if (isHidden(el)) continue;
      const required = el.hasAttribute("required") || el.getAttribute("aria-required") === "true";
      const name = el.getAttribute("name");
      if (tag === "input" && (type === "radio" || type === "checkbox")) {
        // A group is tied together only by its name.
        if (!usable(name)) {
          unreachable++;
          continue;
        }
        const option =
          (el.labels && el.labels.length > 0 ? clean(el.labels[0]?.textContent) : "") ||
          clean(el.getAttribute("value"));
        const existing = groups[name];
        if (existing) {
          existing.options.push(option);
          existing.required = existing.required || required;
          continue;
        }
        const group: GenericRawControl = {
          locator: name,
          kind: type === "radio" ? "radio_group" : "checkbox_group",
          required,
          label: groupLabelOf(el),
          options: [option],
          maxLength: null,
        };
        groups[name] = group;
        controls.push(group);
        continue;
      }
      let kind: string;
      if (tag === "select") kind = el.hasAttribute("multiple") ? "" : "select";
      else if (tag === "textarea") kind = "textarea";
      else if (type === "file") kind = "file";
      else kind = TEXT_TYPES.includes(type) ? "text" : "";
      if (kind === "") {
        unreachable++;
        continue;
      }
      const id = el.getAttribute("id");
      const locator = usable(name) ? name : usable(id) ? id : `@${i}`;
      const options: string[] = [];
      if (kind === "select" && el.options) {
        for (let o = 0; o < el.options.length; o++) {
          const opt = el.options[o];
          // An empty value is the "Please select" placeholder, not a choice.
          if (opt && opt.value !== "") options.push(clean(opt.text));
        }
      }
      const max = clean(el.getAttribute("maxlength"));
      controls.push({
        locator,
        kind,
        required,
        label: labelOf(el),
        options,
        maxLength: /^[1-9][0-9]{0,6}$/.test(max) ? Number(max) : null,
      });
    }
    forms.push({
      action: form.getAttribute?.("action") ?? null,
      method: form.getAttribute?.("method") ?? null,
      controls,
      unreachable,
    });
  }
  return { forms };
}

// Why a page's form can't be the general filler's (reason codes only, never page text).
export const GENERIC_READ_PROBLEMS = [
  "no_form",
  "unreachable_field",
  "duplicate_locator",
  "too_many_fields",
  "too_many_options",
  "unreadable_option",
  "insecure_action",
] as const;
export type GenericReadProblem = (typeof GENERIC_READ_PROBLEMS)[number];

export type GenericRead =
  | { ok: true; formIndex: number; page: GenericFormPage }
  | { ok: false; problem: GenericReadProblem };

// The page reported something outside the shape `collectGenericPage` can produce.
export class GenericCollectedError extends Error {
  override name = "GenericCollectedError";
}

// Limits on what the page may send back: the most forms and controls a page may report, and the
// longest string (the in-page function cuts to it).
export const GENERIC_COLLECT_LIMITS = { forms: 50, controls: 500, options: 500, chars: 1000 };
const KINDS = ["text", "textarea", "select", "radio_group", "checkbox_group", "file"];

// The shape, checked field by field: anything else is the page lying about itself, and throws.
function checkShape(value: unknown): GenericCollected {
  const fail = (what: string): never => {
    throw new GenericCollectedError(`the page reported ${what}`);
  };
  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : fail("a bad object");
  const str = (v: unknown): string =>
    typeof v === "string" && v.length <= GENERIC_COLLECT_LIMITS.chars ? v : fail("a bad string");
  const strOrNull = (v: unknown): string | null => (v === null ? null : str(v));
  const list = (v: unknown, max: number): unknown[] =>
    Array.isArray(v) && v.length <= max ? v : fail("a bad list");
  const forms = list(obj(value).forms, GENERIC_COLLECT_LIMITS.forms).map((raw) => {
    const form = obj(raw);
    const unreachable = form.unreachable;
    if (typeof unreachable !== "number" || !Number.isInteger(unreachable) || unreachable < 0) {
      fail("a bad count");
    }
    return {
      action: strOrNull(form.action),
      method: strOrNull(form.method),
      unreachable: unreachable as number,
      controls: list(form.controls, GENERIC_COLLECT_LIMITS.controls).map((c) => {
        const control = obj(c);
        const kind = str(control.kind);
        if (!KINDS.includes(kind)) fail("a bad kind");
        if (typeof control.required !== "boolean") fail("a bad flag");
        const max = control.maxLength;
        if (max !== null && (typeof max !== "number" || !Number.isInteger(max) || max < 1)) {
          fail("a bad length");
        }
        return {
          locator: str(control.locator),
          kind,
          required: control.required as boolean,
          label: str(control.label),
          options: list(control.options, GENERIC_COLLECT_LIMITS.options).map(str),
          maxLength: max as number | null,
        };
      }),
    };
  });
  return { forms };
}

// A label the filler may show and match: cut to the label limit, and none at all when it holds
// a hidden character or lookalike letters (ADR-0034 item 2: such a label can only map to nothing).
function shownLabel(text: string): string | null {
  const cut = text.slice(0, MAX_LABEL_CHARS).trim();
  if (cut === "") return null;
  if (/[\p{Cc}\p{Cf}]/u.test(cut) || isDisguisedLabel(cut)) return null;
  return cut;
}

// The largest form on the page as the general filler's first page, or why it can't be one.
// `pageUrl` is where the page ended up after redirects: a relative action resolves against it.
export function checkGenericCollected(value: unknown, pageUrl: string): GenericRead {
  const { forms } = checkShape(value);
  let best = -1;
  for (const [index, form] of forms.entries()) {
    const size = form.controls.length;
    if (size > 0 && (best === -1 || size > (forms[best]?.controls.length ?? 0))) best = index;
  }
  const form = forms[best];
  if (!form) return { ok: false, problem: "no_form" };
  if (form.unreachable > 0) return { ok: false, problem: "unreachable_field" };
  if (form.controls.length > MAX_GENERIC_FIELDS) return { ok: false, problem: "too_many_fields" };
  const locators = form.controls.map((c) => c.locator);
  if (new Set(locators).size !== locators.length) {
    return { ok: false, problem: "duplicate_locator" };
  }
  // Where the form posts: its action resolved against the page, https only.
  let actionHost: string;
  try {
    const action = new URL(form.action ?? "", pageUrl);
    if (action.protocol !== "https:") return { ok: false, problem: "insecure_action" };
    actionHost = action.hostname.toLowerCase();
  } catch {
    return { ok: false, problem: "insecure_action" };
  }
  const fields = [];
  for (const control of form.controls) {
    if (control.options.length > MAX_GENERIC_OPTIONS) {
      return { ok: false, problem: "too_many_options" };
    }
    // An option is picked by its index, so a dropped or blanked one would shift the rest: a form
    // with an option the filler can't show is refused whole.
    const options = control.options.map((o) => o.slice(0, MAX_LABEL_CHARS).trim());
    if (options.some((o) => o === "" || /[\p{Cc}\p{Cf}]/u.test(o))) {
      return { ok: false, problem: "unreadable_option" };
    }
    fields.push({
      locator: control.locator,
      kind: control.kind as GenericFormPage["fields"][number]["kind"],
      required: control.required,
      label: shownLabel(control.label),
      options,
      maxLength: control.maxLength,
    });
  }
  const method = (form.method ?? "").trim().toLowerCase() === "post" ? "post" : "get";
  const parsed = GenericFormPage.safeParse({ actionHost, method, fields });
  // The domain's own schema has the last word: anything it refuses (a locator or label shape this
  // check let through) is an option or label the filler can't hold.
  if (!parsed.success) return { ok: false, problem: "unreadable_option" };
  return { ok: true, formIndex: best, page: parsed.data };
}
