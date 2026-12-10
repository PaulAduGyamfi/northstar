import type { GenericFormPage } from "@northstar/domain";
import {
  checkGenericCollected,
  type GenericCollected,
  type GenericReadProblem,
} from "./generic-collect.js";

// Ashby's application page (NS-373 slice 2a): Ashby builds it with no <form> element, so the
// driver's own readers find nothing. This reader reads Ashby's own markup instead, exactly as the
// 2026-12-10 recordings show it (`specs/NS-373/spec.md`), and answers in the general reader's raw
// shape, so `checkGenericCollected` keeps every label, option and size rule.
//
// - Only the one application container outside Ashby's voluntary survey is read. The survey and
//   the "Autofill from resume" uploader (outside the container) are never fields.
// - A question is a field entry (`data-field-path`) or a radio or checkbox fieldset. Each entry's
//   controls must be one shape the recordings show: one text input, one textarea, the resume file,
//   a Yes/No pair with its hidden checkbox, or the location box. Anything else, and any control in
//   the container outside a question, counts as unreachable, so the whole page is refused.
// - Required: name and email by their own attribute. Other questions carry only a generated
//   `_required_…` class on their title, trusted only when the name field's title carries it too
//   (so the mark still means required on this page); otherwise every question is required.

// Ashby's own class names and the location box's locator (no name or id: its entry's path).
export const ASHBY = {
  container: "ashby-application-form-container",
  survey: "ashby-survey-form-container",
  entry: "ashby-application-form-field-entry",
  title: "ashby-application-form-question-title",
  submit: "ashby-application-form-submit-button",
  yesNo: "ashby-application-form-input-yesno",
  radioGroup: "ashby-application-form-input-radio-group",
  checkboxGroup: "ashby-application-form-input-checkbox-group",
  autocomplete: "ashby-application-form-input-autocomplete",
  locationPath: "_systemfield_location",
} as const;
export const ASHBY_LOCATION_LOCATOR = `path:${ASHBY.locationPath}`;

// What the page says about itself beyond its fields: how many <form> elements, application
// containers outside the survey, surveys and Ashby submit buttons it holds, and whether its
// required marks were trusted.
export type AshbyFacts = {
  forms: number;
  containers: number;
  surveys: number;
  submits: number;
  marksTrusted: boolean;
};
export type AshbyCollected = GenericCollected & { ashby: AshbyFacts };

// The members of the browser's DOM the reader touches.
type AshbyElement = {
  tagName: string;
  classList: ArrayLike<string>;
  textContent: string | null;
  parentElement: AshbyElement | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selector: string): AshbyElement | null;
  querySelectorAll(selector: string): ArrayLike<AshbyElement>;
  closest(selector: string): AshbyElement | null;
  getClientRects(): ArrayLike<unknown>;
};
type AshbyDocument = {
  querySelectorAll(selector: string): ArrayLike<AshbyElement>;
};

// Self-contained: it runs inside the page (`page.evaluate`), so it uses nothing from outside its
// own body (a test runs it from its own source).
export function collectAshbyPage(_arg: null, d?: AshbyDocument): AshbyCollected {
  const root = d ?? (globalThis as unknown as { document: AshbyDocument }).document;
  const C = {
    container: "ashby-application-form-container",
    survey: "ashby-survey-form-container",
    entry: "ashby-application-form-field-entry",
    title: "ashby-application-form-question-title",
    submit: "ashby-application-form-submit-button",
    yesNo: "ashby-application-form-input-yesno",
    radioGroup: "ashby-application-form-input-radio-group",
    checkboxGroup: "ashby-application-form-input-checkbox-group",
    autocomplete: "ashby-application-form-input-autocomplete",
  };
  const ANSWERABLE = "input, select, textarea, button, [role='combobox'], [contenteditable]";
  const TEXT_TYPES = ["text", "email", "tel", "url"];
  const LIMIT = 1000;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyElement> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const words = (e: AshbyElement | null | undefined): string =>
    (e?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, LIMIT);
  const shown = (e: AshbyElement): boolean => e.getClientRects().length > 0;
  const has = (e: AshbyElement | null | undefined, c: string): boolean =>
    !!e && Array.from(e.classList).includes(c);
  const tag = (e: AshbyElement): string => e.tagName.toLowerCase();
  const type = (e: AshbyElement): string => (e.getAttribute("type") ?? "text").toLowerCase();
  const maxLength = (e: AshbyElement): number | null => {
    const raw = e.getAttribute("maxlength");
    const n = raw === null ? Number.NaN : Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const marked = (title: AshbyElement | null | undefined): boolean =>
    !!title && Array.from(title.classList).some((c) => c.startsWith("_required_"));

  const containers = all(root, `.${C.container}`).filter((c) => c.closest(`.${C.survey}`) === null);
  const facts: AshbyFacts = {
    forms: all(root, "form").length,
    containers: containers.length,
    surveys: all(root, `.${C.survey}`).length,
    submits: all(root, `button.${C.submit}`).length,
    marksTrusted: false,
  };
  const app = containers[0];
  if (containers.length !== 1 || !app) return { forms: [], ashby: facts };
  // The survey is never a field: one inside the application container is a shape the recordings
  // never showed, so the page is refused rather than its questions read.
  if (app.querySelector(`.${C.survey}`) !== null) {
    return {
      forms: [{ action: null, method: "post", unreachable: 1, controls: [] }],
      ashby: facts,
    };
  }

  const nameEntry = app.querySelector(`.${C.entry}[data-field-path="_systemfield_name"]`);
  const nameInput = nameEntry?.querySelector("input[name='_systemfield_name']");
  facts.marksTrusted =
    marked(nameEntry?.querySelector(`.${C.title}`)) && nameInput?.hasAttribute("required") === true;
  const required = (title: AshbyElement | null | undefined, own: boolean): boolean =>
    own || (facts.marksTrusted ? marked(title) : true);

  type Raw = GenericCollected["forms"][number]["controls"][number];
  const controls: Raw[] = [];
  const placed = new Set<AshbyElement>();
  let unreachable = 0;
  const place = (els: AshbyElement[]) => {
    for (const e of els) placed.add(e);
  };

  // One field entry as one field, or null when its controls aren't a shape the recordings show.
  const readEntry = (entry: AshbyElement, inside: AshbyElement[]): Raw | null => {
    const path = entry.getAttribute("data-field-path");
    const title = entry.querySelector(`.${C.title}`);
    const label = words(title);
    const [first, second, third] = inside;
    // One shown text input or textarea, by its name, else its id.
    if (inside.length === 1 && first && shown(first)) {
      const locator = first.getAttribute("name") ?? first.getAttribute("id");
      if (locator === null || locator === "") return null;
      const own = first.hasAttribute("required");
      if (
        tag(first) === "textarea" ||
        (tag(first) === "input" && TEXT_TYPES.includes(type(first)))
      ) {
        const kind = tag(first) === "textarea" ? "textarea" : "text";
        return {
          locator,
          kind,
          required: required(title, own),
          label,
          options: [],
          maxLength: maxLength(first),
        };
      }
      return null;
    }
    // The resume: one file input by its id, else its name, and its one dropzone button.
    if (
      inside.length === 2 &&
      first &&
      second &&
      tag(first) === "input" &&
      type(first) === "file" &&
      tag(second) === "button"
    ) {
      const locator = first.getAttribute("id") ?? first.getAttribute("name");
      if (locator === null || locator === "") return null;
      return {
        locator,
        kind: "file",
        required: required(title, first.hasAttribute("required")),
        label,
        options: [],
        maxLength: null,
      };
    }
    // Yes/No: the box's two buttons, exactly "Yes" then "No", then its one named checkbox.
    const box = entry.querySelector(`.${C.yesNo}`);
    if (
      inside.length === 3 &&
      first &&
      second &&
      third &&
      box !== null &&
      tag(first) === "button" &&
      tag(second) === "button" &&
      words(first) === "Yes" &&
      words(second) === "No" &&
      first.closest(`.${C.yesNo}`) === box &&
      second.closest(`.${C.yesNo}`) === box &&
      tag(third) === "input" &&
      type(third) === "checkbox"
    ) {
      const locator = third.getAttribute("name");
      if (locator === null || locator === "") return null;
      return {
        locator,
        kind: "radio_group",
        required: required(title, false),
        label,
        options: ["Yes", "No"],
        maxLength: null,
      };
    }
    // The location box: the one shown combobox in its own entry, and its one clear button.
    if (
      path === "_systemfield_location" &&
      inside.length >= 1 &&
      inside.length <= 2 &&
      first &&
      shown(first) &&
      tag(first) === "input" &&
      first.getAttribute("role") === "combobox" &&
      has(first, C.autocomplete) &&
      (second === undefined || tag(second) === "button")
    ) {
      return {
        locator: "path:_systemfield_location",
        kind: "combobox",
        required: required(title, false),
        label,
        options: [],
        maxLength: null,
      };
    }
    return null;
  };

  // One radio or checkbox fieldset: every input of its kind under one shared name, each with its
  // own label, and nothing else to answer inside it.
  const readGroup = (group: AshbyElement, inside: AshbyElement[]): Raw | null => {
    const radio = has(group, C.radioGroup);
    const want = radio ? "radio" : "checkbox";
    const names = new Set(inside.map((e) => e.getAttribute("name")));
    const [name] = [...names];
    if (inside.length === 0 || names.size !== 1 || !name) return null;
    const labels = all(group, "label");
    const options: string[] = [];
    for (const input of inside) {
      if (tag(input) !== "input" || type(input) !== want) return null;
      const id = input.getAttribute("id");
      const own = id ? labels.find((l) => l.getAttribute("for") === id) : input.closest("label");
      if (!own) return null;
      options.push(words(own));
    }
    const title =
      group.querySelector("legend") ??
      Array.from(group.parentElement ? all(group.parentElement, `.${C.title}`) : []).find(
        (t) => t.parentElement === group.parentElement,
      ) ??
      null;
    return {
      locator: name,
      kind: radio ? "radio_group" : "checkbox_group",
      required: required(title, false),
      label: words(title),
      options,
      maxLength: null,
    };
  };

  const groupSelector = `fieldset.${C.radioGroup}, fieldset.${C.checkboxGroup}`;
  for (const q of all(app, `.${C.entry}, ${groupSelector}`)) {
    const isEntry = has(q, C.entry);
    // A question inside another question is a shape the recordings never showed.
    if (q.parentElement?.closest(`.${C.entry}, ${groupSelector}`)) continue;
    const inside = all(q, ANSWERABLE);
    const raw = isEntry ? readEntry(q, inside) : readGroup(q, inside);
    if (raw === null) unreachable += Math.max(inside.length, 1);
    else controls.push(raw);
    place(inside);
  }
  // Any control in the container outside a question, but the submit button, is one the filler
  // can't place: the page is refused rather than filled around it.
  for (const e of all(app, ANSWERABLE)) {
    if (!placed.has(e) && !has(e, C.submit)) unreachable++;
  }
  return { forms: [{ action: null, method: "post", unreachable, controls }], ashby: facts };
}

// Why Ashby's page can't be filled, beyond the general reader's own reasons.
export const ASHBY_READ_PROBLEMS = ["has_form", "no_application", "submits", "bad_facts"] as const;
export type AshbyReadProblem = (typeof ASHBY_READ_PROBLEMS)[number];
export type AshbyRead =
  | { ok: true; page: GenericFormPage; marksTrusted: boolean }
  | { ok: false; problem: AshbyReadProblem | GenericReadProblem };

// Ashby's own checks, then the general reader's (labels, options, sizes and the domain schema).
// `pageUrl` is where the page ended up: the application posts to its own host.
export function checkAshbyCollected(value: unknown, pageUrl: string): AshbyRead {
  const facts = (value as { ashby?: unknown } | null)?.ashby as Record<string, unknown> | undefined;
  const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (
    typeof facts !== "object" ||
    facts === null ||
    !count(facts.forms) ||
    !count(facts.containers) ||
    !count(facts.surveys) ||
    !count(facts.submits) ||
    typeof facts.marksTrusted !== "boolean"
  ) {
    return { ok: false, problem: "bad_facts" };
  }
  // A page with a form is one Ashby changed: the form readers judge it, never this one.
  if (facts.forms !== 0) return { ok: false, problem: "has_form" };
  if (facts.containers !== 1) return { ok: false, problem: "no_application" };
  if (facts.submits !== 1) return { ok: false, problem: "submits" };
  const read = checkGenericCollected(value, pageUrl, ["combobox"]);
  if (!read.ok) return read;
  return { ok: true, page: read.page, marksTrusted: facts.marksTrusted };
}
