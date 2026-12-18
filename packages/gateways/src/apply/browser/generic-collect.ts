import {
  GenericFormPage,
  genericOptionLimit,
  hostedFormHost,
  hostedFormMatches,
  isDisguisedLabel,
  MAX_GENERIC_FIELDS,
  MAX_LABEL_CHARS,
  MAX_QUESTION_LABEL_CHARS,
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

// One control as the page shows it. `locator` is its name when that name is this element's alone,
// else its id when that id is one element's alone and nobody's name, else its place in the form
// (`@<index>` into the form's elements). No name or id starting with "@" is ever used, so the
// driver (7b) resolves a locator the same way: "@" means place, else exactly one element by name,
// else exactly one by id. A group's locator is its name, shared by its members alone.
export type GenericRawControl = {
  locator: string;
  kind: string;
  required: boolean;
  label: string;
  options: string[];
  maxLength: number | null;
};
export type GenericRawForm = {
  // The browser-resolved action for an explicit target and the method as written.
  action: string | null;
  method: string | null;
  controls: GenericRawControl[];
  // Answerable controls the filler can't name or fill: a radio or checkbox with no name, a
  // multi-select, an input of a kind it doesn't type into.
  unreachable: number;
  // Optional fields left out because the page doesn't draw them (NS-520): a count, never a name.
  undrawn?: number;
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
  // Whether the page draws the control at all (NS-520): a section around it may be what is hidden,
  // by an attribute or a stylesheet. The browser's own layout decides. A marker on an ancestor does
  // not: an open dialog puts `aria-hidden` on a form that still shows. A stand-in with no layout
  // counts as drawn unless it or an ancestor has `hidden` or an inline `display:none`.
  const isDrawn = (el: DomElement): boolean => {
    if (typeof el.getBoundingClientRect === "function") {
      const box = el.getBoundingClientRect();
      const view = globalThis as { getComputedStyle?: (node: unknown) => { visibility?: string } };
      // A closed <details> keeps its fields' sizes, so the browser is asked that too.
      const { checkVisibility } = el as { checkVisibility?: () => boolean };
      if (checkVisibility?.call(el) === false) return false;
      const visibility = view.getComputedStyle?.(el).visibility ?? "visible";
      return box.width > 0 && box.height > 0 && visibility === "visible";
    }
    for (let up: DomElement | null = el; up; up = up.parentElement ?? null) {
      const style = clean(up.getAttribute("style")).toLowerCase().replace(/\s/g, "");
      if (up.hasAttribute("hidden") || style.includes("display:none")) return false;
    }
    return true;
  };
  // A locator must be one plain selector input: printable ASCII, at most 300 characters. A name or
  // id starting with "@" is never used, so it can't pass for another control's place.
  const usable = (s: string | null): s is string =>
    s !== null && /^[\x21-\x7E]{1,300}$/.test(s) && !s.startsWith("@");
  // Every id named in an aria-labelledby, joined: the label it points at.
  const labelledBy = (el: DomElement): string => {
    const by = clean(el.getAttribute("aria-labelledby"));
    if (!by || !d.getElementById) return "";
    const parts: string[] = [];
    for (const id of by.split(" ")) {
      const target = d.getElementById(id);
      if (!target) continue;
      const part = clean(target.textContent);
      // A part already at the cut may be a cut one (NS-490): passed on whole, never trimmed again,
      // so it still reads as cut where the label is checked.
      if (part.length >= 1000) return part;
      parts.push(part);
    }
    return clean(parts.join(" "));
  };
  const hasClass = (el: DomElement, name: string): boolean =>
    ` ${clean(el.getAttribute("class")).toLowerCase()} `.includes(` ${name} `);
  // Lever's form (NS-468, recorded 2026-12-17): each question is an `application-question` block
  // whose words sit in its own `div.application-label`, apart from the field, so a custom question's
  // field has no <label> and a standard one's wraps the whole block. The nearest ancestor holding
  // exactly one such label as a direct child, itself or its parent the question block, names the
  // control, with Lever's required mark (✱) left out. Null when no such block names it (the usual
  // order then applies); "" when one does but can't name it alone, so it maps to nothing: the
  // label is hidden, the block holds more than one control or group, or the control's own label
  // doesn't hold the block's words.
  const answerable = (e: DomElement): string | null => {
    const tag = e.tagName.toLowerCase();
    const type = clean(e.getAttribute("type")).toLowerCase();
    if (tag === "select" || tag === "textarea") return `@${tag}`;
    if (tag !== "input" || ["hidden", "submit", "button", "reset", "image"].includes(type)) {
      return null;
    }
    return type === "radio" || type === "checkbox" ? `name:${e.getAttribute("name") ?? ""}` : "@";
  };
  const starless = (s: string | null | undefined): string =>
    clean((s ?? "").replace(/\u2731/g, " ")).toLowerCase();
  const questionLabelOf = (el: DomElement, own: string): string | null => {
    let up = el.parentElement ?? null;
    for (let depth = 0; up && depth < 8; depth++) {
      const kids = up.children;
      let found: DomElement | null = null;
      let count = 0;
      for (let k = 0; kids && k < kids.length; k++) {
        const kid = kids[k];
        if (kid && kid.tagName.toLowerCase() === "div" && hasClass(kid, "application-label")) {
          found = kid;
          count++;
        }
      }
      if (count > 1) return null;
      if (found) {
        const block =
          hasClass(up, "application-question") ||
          (up.parentElement ? hasClass(up.parentElement, "application-question") : false);
        if (!block) return null;
        if (isHidden(found) || isHidden(up)) return "";
        // One control, or one group of radios or boxes sharing a name, under the label's holder.
        const inside = up.getElementsByTagName?.("*");
        if (!inside) return "";
        const controls = new Set<string>();
        for (let i = 0; i < inside.length; i++) {
          const e = inside[i];
          const key = e ? answerable(e) : null;
          if (key === "@" || key === "@select" || key === "@textarea") controls.add(`${key}${i}`);
          else if (key) controls.add(key);
        }
        if (controls.size !== 1) return "";
        const words = clean((found.textContent ?? "").replace(/\u2731/g, " "));
        if (own && !starless(own).includes(words.toLowerCase())) return "";
        return words;
      }
      if (hasClass(up, "application-question")) return null;
      up = up.parentElement ?? null;
    }
    return null;
  };
  // A control's own label, in ADR-0034's order: its <label>, aria-label, aria-labelledby, then
  // its placeholder.
  const labelOf = (el: DomElement): string => {
    const own = el.labels && el.labels.length > 0 ? clean(el.labels[0]?.textContent) : "";
    const usual =
      own ||
      clean(el.getAttribute("aria-label")) ||
      labelledBy(el) ||
      clean(el.getAttribute("placeholder"));
    return questionLabelOf(el, usual) ?? usual;
  };
  // A radio or checkbox group's label: the nearest ancestor marked as the group
  // (role="radiogroup" or "group": its aria-label or aria-labelledby), else the legend of the
  // fieldset around it. A member's own aria-label names that member's option, never the group.
  const groupLabelOf = (el: DomElement): string => {
    const usual = usualGroupLabelOf(el);
    return questionLabelOf(el, usual) ?? usual;
  };
  const usualGroupLabelOf = (el: DomElement): string => {
    let up = el.parentElement ?? null;
    for (let depth = 0; up && depth < 10; depth++) {
      const role = up.getAttribute("role");
      if (role === "radiogroup" || role === "group") {
        const named = clean(up.getAttribute("aria-label")) || labelledBy(up);
        if (named) return named;
      }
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
    // Radio and checkbox groups by name, in the order their first member appears. A Map, so a
    // name such as "__proto__" is just a name.
    const groups = new Map<string, GenericRawControl>();
    let unreachable = 0;
    let undrawn = 0;
    // How many elements of the form carry each name and each id, and the kinds of control each
    // name is on: a locator is used only when it finds exactly the control it was read from.
    const nameCount = new Map<string, number>();
    const idCount = new Map<string, number>();
    const nameKinds = new Map<string, string>();
    // The same, leaving out hidden inputs: a box paired with a hidden input of its name (the value
    // sent while it is unticked) is still one kind of control.
    const shownKinds = new Map<string, string>();
    for (let i = 0; i < form.elements.length; i++) {
      const el = form.elements[i];
      if (!el) continue;
      const n = el.getAttribute("name");
      const id = el.getAttribute("id");
      const kindHere = `${el.tagName.toLowerCase()}:${clean(el.getAttribute("type")).toLowerCase()}`;
      if (n !== null) {
        nameCount.set(n, (nameCount.get(n) ?? 0) + 1);
        const seen = nameKinds.get(n);
        nameKinds.set(n, seen === undefined || seen === kindHere ? kindHere : "mixed");
        if (kindHere !== "input:hidden") {
          const shownSeen = shownKinds.get(n);
          shownKinds.set(n, shownSeen === undefined || shownSeen === kindHere ? kindHere : "mixed");
        }
      }
      if (id !== null) idCount.set(id, (idCount.get(id) ?? 0) + 1);
    }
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
      // A disabled control is never sent, and a read-only one keeps the page's own value.
      if (el.hasAttribute("disabled") || el.hasAttribute("readonly")) continue;
      const required = el.hasAttribute("required") || el.getAttribute("aria-required") === "true";
      const group = tag === "input" && (type === "radio" || type === "checkbox");
      // A hidden control the form needs (required, or a styled radio or checkbox whose native
      // input is hidden) can't be filled here: the form is refused rather than read without it.
      // An optional hidden text field (a trap for bots) is left out.
      if (isHidden(el)) {
        if (required || group) unreachable++;
        continue;
      }
      const name = el.getAttribute("name");
      if (group) {
        // A group is tied together only by its name, and every element with that name must be
        // the same kind of control.
        if (!usable(name) || nameKinds.get(name) === "mixed") {
          // An optional box whose name only a hidden input shares (Lever's marketing consent,
          // NS-468) is left alone: it is never ticked, so the form needn't be refused for it.
          // Only while unticked: a box the page ticked would be sent without Paul seeing it.
          if (
            !required &&
            usable(name) &&
            shownKinds.get(name) !== "mixed" &&
            !el.hasAttribute("checked") &&
            el.checked !== true
          ) {
            continue;
          }
          unreachable++;
          continue;
        }
        const option =
          (el.labels && el.labels.length > 0 ? clean(el.labels[0]?.textContent) : "") ||
          clean(el.getAttribute("aria-label")) ||
          clean(el.getAttribute("value"));
        const existing = groups.get(name);
        if (existing) {
          existing.options.push(option);
          existing.required = existing.required || required;
          continue;
        }
        const control: GenericRawControl = {
          locator: name,
          kind: type === "radio" ? "radio_group" : "checkbox_group",
          required,
          label: groupLabelOf(el),
          options: [option],
          maxLength: null,
        };
        groups.set(name, control);
        controls.push(control);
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
      // An optional field in a hidden section (NS-520: Lever's disability signature) is left out
      // and counted: the browser would wait its whole limit to type there. A select is left out
      // only with what is around it, since a page may draw its own list over a hidden one. A
      // required field stays, and so does a file input, often hidden behind its own button.
      if (
        !required &&
        kind !== "file" &&
        !isDrawn(el) &&
        !(kind === "select" && el.parentElement && isDrawn(el.parentElement))
      ) {
        undrawn++;
        continue;
      }
      // By name when that name is this element's alone; else by id when that id is one element's
      // alone and no element is named it; else by its place in the form.
      const id = el.getAttribute("id");
      const locator =
        usable(name) && nameCount.get(name) === 1
          ? name
          : usable(id) && idCount.get(id) === 1 && !nameCount.has(id)
            ? id
            : `@${i}`;
      // A select's choices: every option but the "Please select" placeholder (an empty value) and
      // disabled ones, in order. The driver picks by place in exactly this list.
      const options: string[] = [];
      if (kind === "select" && el.options) {
        for (let o = 0; o < el.options.length; o++) {
          const opt = el.options[o] as { text: string; value: string; disabled?: boolean };
          if (opt && opt.value !== "" && opt.disabled !== true) options.push(clean(opt.text));
          // The answer's own bound (GENERIC_COLLECT_LIMITS.options), one past the longest list a
          // field may hold (NS-496): a longer list is kept cut at that, so the check says it has
          // too many options (`too_many_options`) instead of refusing the whole answer.
          if (options.length >= 5001) break;
        }
      }
      const max = clean(el.getAttribute("maxlength"));
      controls.push({
        locator,
        kind,
        required,
        label: labelOf(el),
        options,
        // At most 1,000,000, the package's own bound; a larger limit is no limit worth keeping.
        maxLength: /^[1-9][0-9]{0,5}$/.test(max) || max === "1000000" ? Number(max) : null,
      });
    }
    // A lone checkbox ("I agree…") has no group label of its own: its option's label is the
    // question.
    for (const control of controls) {
      if (
        control.kind === "checkbox_group" &&
        control.label === "" &&
        control.options.length === 1
      ) {
        control.label = control.options[0] ?? "";
      }
    }
    // A <base> element can change a relative action even on a correctly pinned page.
    // Preserve the resolved destination; the fallback is for stand-in documents.
    const action = form.getAttribute?.("action") ?? null;
    forms.push({
      action: action ? ((form as { action?: string }).action ?? action) : action,
      method: form.getAttribute?.("method") ?? null,
      controls,
      unreachable,
      undrawn,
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
  "bad_method",
  "too_large",
  // The domain's own schema refused what this check let through.
  "unreadable_form",
] as const;
export type GenericReadProblem = (typeof GENERIC_READ_PROBLEMS)[number];

export type GenericRead =
  // `formCount`: how many forms the reader saw, so the driver can check `collectPage` saw the same.
  // `undrawn`: how many optional fields the page doesn't draw were left out, when any were.
  | { ok: true; formIndex: number; formCount: number; page: GenericFormPage; undrawn?: number }
  | { ok: false; problem: GenericReadProblem };

// The page reported something outside the shape `collectGenericPage` can produce.
export class GenericCollectedError extends Error {
  override name = "GenericCollectedError";
}

// Limits on what the page may send back: the most forms and controls a page may report, and the
// longest string (the in-page function cuts to it).
export const GENERIC_COLLECT_LIMITS = { forms: 50, controls: 500, options: 5001, chars: 1000 };
// The most the whole answer may hold across its forms: a page can't make Node keep more than this
// (the answer is deserialized before this check runs, so this bounds what is kept, not what the
// page sends; the step's time limit bounds that).
// Options: a page's own total (MAX_GENERIC_FIELDS × MAX_GENERIC_OPTIONS), NS-496.
export const GENERIC_COLLECT_BUDGET = { controls: 1000, options: 20_000, chars: 2_000_000 };
const KINDS = ["text", "textarea", "select", "radio_group", "checkbox_group", "file"];

// The shape, checked field by field: anything else is the page lying about itself, and throws.
function checkShape(value: unknown, kinds: readonly string[]): GenericCollected {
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
    const count = (v: unknown): number =>
      typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : fail("a bad count");
    return {
      action: strOrNull(form.action),
      method: strOrNull(form.method),
      unreachable: count(form.unreachable),
      undrawn: count(form.undrawn ?? 0),
      controls: list(form.controls, GENERIC_COLLECT_LIMITS.controls).map((c) => {
        const control = obj(c);
        const kind = str(control.kind);
        if (!kinds.includes(kind)) fail("a bad kind");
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

// Whether the whole answer stays within the budget, counted across every form.
function withinBudget({ forms }: GenericCollected): boolean {
  let controls = 0;
  let options = 0;
  let chars = 0;
  for (const form of forms) {
    chars += (form.action?.length ?? 0) + (form.method?.length ?? 0);
    for (const c of form.controls) {
      controls++;
      options += c.options.length;
      chars += c.locator.length + c.label.length;
      for (const o of c.options) chars += o.length;
    }
  }
  const b = GENERIC_COLLECT_BUDGET;
  return controls <= b.controls && options <= b.options && chars <= b.chars;
}

// A label the filler may show and match, or none (ADR-0034 item 2: such a label can only map to
// nothing): none when it is longer than the label limit, since a cut could drop the words that
// change its meaning ("… not"), and none when it holds a hidden character or lookalike letters.
function shownLabel(text: string): string | null {
  // The page's reader trims before it cuts at GENERIC_COLLECT_LIMITS.chars, so a cut label can
  // end in a space: its length is judged before trimming, and one that long may be a cut one,
  // refused like a longer one (NS-490).
  if (text.length >= GENERIC_COLLECT_LIMITS.chars) return null;
  const label = text.trim();
  if (label === "" || label.length > MAX_QUESTION_LABEL_CHARS) return null;
  if (/[\p{Cc}\p{Cf}]/u.test(label) || isDisguisedLabel(label)) return null;
  return label;
}

// Whether a field's options can all be shown as they are: none longer than the label limit (never
// cut), none hidden, disguised or blank, and no two alike, so Paul can tell each choice apart.
function showableOptions(options: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const raw of options) {
    const option = raw.trim();
    if (option === "" || option.length > MAX_LABEL_CHARS) return false;
    if (/[\p{Cc}\p{Cf}]/u.test(option) || isDisguisedLabel(option)) return false;
    const key = option.normalize("NFKC").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

// The largest form on the page as the general filler's first page, or why it can't be one.
// `pageUrl` is where the page ended up after redirects: a relative action resolves against it.
// `extraKinds`: kinds a site's own reader may report beyond the general reader's (Ashby's
// location box is a `combobox`, NS-373); the general reader never passes any.
export function checkGenericCollected(
  value: unknown,
  pageUrl: string,
  extraKinds: readonly "combobox"[] = [],
): GenericRead {
  const collected = checkShape(value, [...KINDS, ...extraKinds]);
  if (!withinBudget(collected)) return { ok: false, problem: "too_large" };
  const { forms } = collected;
  // The largest form by every answerable control it has, unreachable and undrawn ones included, so an
  // application form with a field the filler can't fill is refused rather than passed over for a
  // smaller one. On a tie the first wins. The driver (7b) then judges this same form index with
  // collectPage's facts and never picks a form of its own.
  const size = (form: GenericRawForm): number =>
    form.controls.length + form.unreachable + (form.undrawn ?? 0);
  let best = -1;
  for (const [index, form] of forms.entries()) {
    if (size(form) > 0 && (best === -1 || size(form) > size(forms[best] as GenericRawForm))) {
      best = index;
    }
  }
  const form = forms[best];
  if (!form) return { ok: false, problem: "no_form" };
  if (form.unreachable > 0) return { ok: false, problem: "unreachable_field" };
  if (form.controls.length === 0) return { ok: false, problem: "no_form" };
  if (form.controls.length > MAX_GENERIC_FIELDS) return { ok: false, problem: "too_many_fields" };
  const locators = form.controls.map((c) => c.locator);
  if (new Set(locators).size !== locators.length) {
    return { ok: false, problem: "duplicate_locator" };
  }
  // Where the form posts: its action resolved against the page, https only.
  let actionHost: string;
  try {
    const action = new URL(form.action ?? "", pageUrl);
    if (action.protocol !== "https:" || !hostedFormMatches(pageUrl, action.href))
      return { ok: false, problem: "insecure_action" };
    if (hostedFormHost(new URL(pageUrl).hostname) && form.method?.toLowerCase() !== "post")
      return { ok: false, problem: "bad_method" };
    actionHost = action.hostname.toLowerCase();
    // A dotted host name only: no single label or trailing dot, and no IP address (an IPv6 one
    // keeps its brackets, so the pattern refuses it; an IPv4 one ends in an all-digit label).
    if (
      !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
        actionHost,
      ) ||
      /\.[0-9]+$/.test(actionHost)
    ) {
      return { ok: false, problem: "insecure_action" };
    }
  } catch {
    return { ok: false, problem: "insecure_action" };
  }
  const fields = [];
  for (const control of form.controls) {
    const label = shownLabel(control.label);
    if (control.options.length > genericOptionLimit(control.kind)) {
      return { ok: false, problem: "too_many_options" };
    }
    // An option is picked by its index, so a dropped, cut or blanked one would shift or blur the
    // rest: a form with an option the filler can't show as it is is refused whole.
    if (!showableOptions(control.options)) return { ok: false, problem: "unreadable_option" };
    const options = control.options.map((o) => o.trim());
    fields.push({
      locator: control.locator,
      kind: control.kind as GenericFormPage["fields"][number]["kind"],
      required: control.required,
      label,
      options,
      maxLength: control.maxLength,
    });
  }
  // No method attribute means GET in HTML; any value but get or post (dialog, a typo) is refused.
  const rawMethod = (form.method ?? "get").trim().toLowerCase() || "get";
  if (rawMethod !== "get" && rawMethod !== "post") return { ok: false, problem: "bad_method" };
  const method: "get" | "post" = rawMethod;
  const parsed = GenericFormPage.safeParse({ actionHost, method, fields });
  // The domain's own schema has the last word on anything this check let through.
  if (!parsed.success) return { ok: false, problem: "unreadable_form" };
  return {
    ok: true,
    formIndex: best,
    formCount: forms.length,
    page: parsed.data,
    ...(form.undrawn ? { undrawn: form.undrawn } : {}),
  };
}
