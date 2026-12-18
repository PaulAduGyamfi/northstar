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
// - Two shapes are left alone, never filled (NS-462, from the 2026-12-16 recordings): the phone
//   entry's texting-consent radios, while both are unticked and not required (Northstar never
//   consents to marketing), and an optional education history entry while every control in it is
//   still empty. Either one in any other state refuses the page.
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
  textingConsent: "ashby-application-form-texting-consent-description",
  educationPath: "_systemfield_education_history",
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
    textingConsent: "ashby-application-form-texting-consent-description",
    educationPath: "_systemfield_education_history",
  };
  const ANSWERABLE = "input, select, textarea, button, [role='combobox'], [contenteditable]";
  const TEXT_TYPES = ["text", "email", "tel", "url"];
  const LIMIT = 1000;
  const all = (from: { querySelectorAll(s: string): ArrayLike<AshbyElement> }, s: string) =>
    Array.from(from.querySelectorAll(s));
  const words = (e: AshbyElement | null | undefined): string =>
    (e?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, LIMIT);
  // Shown as the general reader judges it, and by the browser's own computed style too: a field
  // hidden from sight (a robots-only honeypot) is never one to fill.
  const HIDDEN_CLASSES = ["hidden", "visually-hidden", "sr-only", "d-none"];
  const shown = (e: AshbyElement): boolean => {
    if (e.getClientRects().length === 0) return false;
    if (e.hasAttribute("hidden") || e.getAttribute("aria-hidden") === "true") return false;
    if (Array.from(e.classList).some((c) => HIDDEN_CLASSES.includes(c.toLowerCase()))) return false;
    const style = (e.getAttribute("style") ?? "").toLowerCase().replace(/\s/g, "");
    if (style.includes("display:none") || style.includes("visibility:hidden")) return false;
    const view = globalThis as unknown as {
      getComputedStyle?: (el: unknown) => { visibility: string; opacity: string; display: string };
    };
    const computed = view.getComputedStyle?.(e);
    return (
      !computed ||
      (computed.visibility === "visible" && computed.opacity !== "0" && computed.display !== "none")
    );
  };
  // A locator is one plain selector input, as the general reader's: printable ASCII, at most 300
  // characters, never starting with "@" (a place) or "path:" (the location box's own locator).
  const usable = (v: string | null): v is string =>
    v !== null && /^[\x21-\x7E]{1,300}$/.test(v) && !v.startsWith("@") && !v.startsWith("path:");
  // How many elements in the whole page carry this name or id: a driver finds a field page-wide,
  // so a locator must name exactly its own control (or its own group's inputs).
  const named = (v: string): number =>
    all(root, "[name]").filter((e) => e.getAttribute("name") === v).length;
  const ided = (v: string): number =>
    all(root, "[id]").filter((e) => e.getAttribute("id") === v).length;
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
    // Ashby's submit button, counted only when shown and outside the survey: one hidden, or one
    // a script put in the survey, makes the count wrong and the page refused.
    submits: all(root, `button.${C.submit}`).filter(
      (b) => shown(b) && b.closest(`.${C.survey}`) === null,
    ).length,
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
  // With no title there is no mark to trust, so such a question is required too.
  const required = (title: AshbyElement | null | undefined, own: boolean): boolean =>
    own || !facts.marksTrusted || !title || marked(title);

  type Raw = GenericCollected["forms"][number]["controls"][number];
  const controls: Raw[] = [];
  const placed = new Set<AshbyElement>();
  let unreachable = 0;
  const place = (els: AshbyElement[]) => {
    for (const e of els) placed.add(e);
  };

  const groupSelector = `fieldset.${C.radioGroup}, fieldset.${C.checkboxGroup}`;
  const groupTitle = (group: AshbyElement): AshbyElement | null => {
    const own = all(group, `.${C.title}`);
    const parent = group.parentElement;
    const beside = (s: string) =>
      parent ? all(parent, s).filter((e) => e.parentElement === parent) : [];
    const titles = beside(`.${C.title}`);
    return (
      group.querySelector("legend") ??
      (own.length === 1 ? own[0] : null) ??
      (titles.length === 1 && beside(groupSelector).length === 1 ? titles[0] : null) ??
      null
    );
  };
  // One field entry as one field, or null when its controls aren't a shape the recordings show.
  const readEntry = (entry: AshbyElement, inside: AshbyElement[]): Raw | null => {
    const path = entry.getAttribute("data-field-path");
    const title = entry.querySelector(`.${C.title}`);
    const label = words(title);
    const [first, second, third] = inside;
    // One shown text input or textarea, by its name alone in the page, else its id alone in it,
    // whose title's `for` names it.
    if (inside.length === 1 && first && shown(first)) {
      const name = first.getAttribute("name");
      const id = first.getAttribute("id");
      const locator =
        usable(name) && named(name) === 1
          ? name
          : usable(id) && ided(id) === 1 && named(id) === 0
            ? id
            : null;
      if (locator === null || !id || title?.getAttribute("for") !== id) return null;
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
    // The resume: one file input by its id, else its name, and its dropzone buttons (Upload before
    // attaching; Replace plus optional Remove/Preview buttons once Ashby attaches the file).
    const fileInputs = inside.filter((e) => tag(e) === "input" && type(e) === "file");
    const buttons = inside.filter((e) => tag(e) === "button");
    const fileInput = fileInputs[0];
    if (
      fileInput &&
      fileInputs.length === 1 &&
      buttons.length >= 1 &&
      buttons.length <= 3 &&
      fileInputs.length + buttons.length === inside.length
    ) {
      const id = fileInput.getAttribute("id");
      const name = fileInput.getAttribute("name");
      const locator =
        usable(id) && ided(id) === 1 && named(id) === 0
          ? id
          : usable(name) && named(name) === 1
            ? name
            : null;
      if (locator === null) return null;
      return {
        locator,
        kind: "file",
        required: required(title, fileInput.hasAttribute("required")),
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
      type(third) === "checkbox" &&
      third.closest(`.${C.yesNo}`) === box
    ) {
      const locator = third.getAttribute("name");
      if (!usable(locator) || named(locator) !== 1) return null;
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

  // The field path a fieldset's question can be found by: the same on every load, unlike its
  // inputs' ids. Only from the plain element holding the fieldset, when it is the page's one with
  // that path, holds nothing to answer outside the fieldset, and is what the title's `for` names.
  const pathOf = (group: AshbyElement, inside: AshbyElement[]): string | null => {
    const holder = group.parentElement;
    const path = holder?.getAttribute("data-field-path") ?? null;
    if (!holder || !usable(path) || has(holder, C.entry)) return null;
    const holders = all(root, "[data-field-path]").filter(
      (e) => e.getAttribute("data-field-path") === path,
    );
    if (holders.length !== 1) return null;
    // Everything to answer in the holder is one of the fieldset's own controls.
    if (all(holder, ANSWERABLE).some((e) => !inside.includes(e))) return null;
    return groupTitle(group)?.getAttribute("for") === path ? path : null;
  };

  // A checkbox fieldset whose boxes don't share one name of their own (NS-466, Plaid's
  // 2026-12-17 recording): each box is named by its option's own words (two questions offering
  // the same options share them) and has an id that changes on every load. Its question is the
  // plain element holding it, whose `data-field-path` is the page's one with that path and is what
  // the title's `for` names; that element holds nothing to answer outside the fieldset. The
  // question is then found by that path and its boxes by place (`path:<field path>`). Null for
  // any other shape.
  const readPathCheckboxes = (group: AshbyElement, inside: AshbyElement[]): Raw | null => {
    if (!has(group, C.checkboxGroup) || inside.length === 0) return null;
    const path = pathOf(group, inside);
    const title = groupTitle(group);
    // Never one of Ashby's own system fields (the location box's path is its locator).
    if (path === null || path.startsWith("_systemfield_") || !title) return null;
    const labels = all(group, "label");
    const options: string[] = [];
    for (const input of inside) {
      if (tag(input) !== "input" || type(input) !== "checkbox") return null;
      const id = input.getAttribute("id");
      const own = id ? labels.filter((l) => l.getAttribute("for") === id) : [];
      const option = words(own[0]);
      if (own.length !== 1 || option === "" || input.getAttribute("name") !== option) return null;
      options.push(option);
    }
    // Picked by place: two boxes saying the same words would be a guess.
    if (new Set(options).size !== options.length) return null;
    return {
      locator: `path:${path}`,
      kind: "checkbox_group",
      required: required(title, false),
      label: words(title),
      options,
      maxLength: null,
    };
  };

  const randomPrefix = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}_/i;
  // One radio or checkbox fieldset: every input of its kind under one shared name, each with its
  // own label, and nothing else to answer inside it.
  const readGroup = (group: AshbyElement, inside: AshbyElement[]): Raw | null =>
    readNamedGroup(group, inside) ?? readPathCheckboxes(group, inside);
  const readNamedGroup = (group: AshbyElement, inside: AshbyElement[]): Raw | null => {
    const radio = has(group, C.radioGroup);
    const want = radio ? "radio" : "checkbox";
    const names = new Set(inside.map((e) => e.getAttribute("name")));
    const [name] = [...names];
    // One shared name, carried by this group's inputs and nothing else in the page.
    if (inside.length === 0 || names.size !== 1 || !usable(name ?? null) || !name) return null;
    if (named(name) !== inside.length) return null;
    const labels = all(group, "label");
    const options: string[] = [];
    for (const input of inside) {
      if (tag(input) !== "input" || type(input) !== want) return null;
      const id = input.getAttribute("id");
      const own = id ? labels.find((l) => l.getAttribute("for") === id) : input.closest("label");
      if (!own) return null;
      options.push(words(own));
    }
    // Its title: its own legend, else the one title beside it, only when its parent holds exactly
    // one title and one group (with two, which title is whose would be a guess).
    const title = groupTitle(group);
    if (!title) return null;
    // Radios named `<random id>_<field path>` get another name on every load (NS-532), which would
    // lose the answer saved for them: such a question is found by its path and its radios by place.
    const path = radio ? pathOf(group, inside) : null;
    const stable =
      path !== null &&
      path !== "_systemfield_location" &&
      randomPrefix.test(name) &&
      name.replace(randomPrefix, "") === path;
    return {
      locator: stable ? `path:${path}` : name,
      kind: radio ? "radio_group" : "checkbox_group",
      required: required(title, false),
      label: words(title),
      options,
      maxLength: null,
    };
  };

  const unchecked = (input: AshbyElement): boolean =>
    !input.hasAttribute("required") &&
    !input.hasAttribute("checked") &&
    !(input as AshbyElement & { checked?: boolean }).checked;
  // Ashby's optional survey radio names start with a per-render UUID. A blank group with this
  // shape is left alone, so its unstable selector cannot invalidate the approved application.
  const volatileSurveyName =
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}_[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  // The texting-consent radios under a phone entry (NS-462): exactly two radios in the entry's one
  // consent box, "Yes…" then "No…", under one name nothing else in the page carries, neither
  // required nor ticked. Answers every control in the box to leave alone, or null for any other
  // shape. Rich text the box shows (`contenteditable="false"`) is part of it, never a field.
  const textingConsent = (entry: AshbyElement): AshbyElement[] | null => {
    const boxes = all(entry, `.${C.textingConsent}`);
    const box = boxes[0];
    if (boxes.length !== 1 || !box) return null;
    const controls = all(box, ANSWERABLE);
    const radios = controls.filter((e) => tag(e) === "input" && type(e) === "radio");
    const rest = controls.filter((e) => !radios.includes(e));
    if (radios.length !== 2 || !rest.every((e) => e.getAttribute("contenteditable") === "false"))
      return null;
    const name = radios[0]?.getAttribute("name") ?? null;
    if (!name || radios.some((r) => r.getAttribute("name") !== name) || named(name) !== 2)
      return null;
    // Nothing in the box says the choice is required: no `aria-required` radio, no marked title.
    if (radios.some((r) => r.getAttribute("aria-required") === "true")) return null;
    if (all(box, `.${C.title}`).some((t) => marked(t))) return null;
    const labels = radios.map((r) => words(r.closest("label")));
    if (!/^Yes\b/.test(labels[0] ?? "") || !/^No\b/.test(labels[1] ?? "")) return null;
    return radios.every(unchecked) ? controls : null;
  };
  // An optional education history entry Northstar leaves blank (NS-462): its title not required by
  // the page's trusted marks, and every control still empty (text and combobox boxes blank, each
  // select on its first option, the checkbox unticked, nothing marked required). Its buttons
  // (Delete, "+ Add Education", the school box's clear) are never pressed.
  const blankEducation = (entry: AshbyElement, inside: AshbyElement[]): boolean => {
    if (entry.getAttribute("data-field-path") !== C.educationPath) return false;
    if (required(entry.querySelector(`.${C.title}`), false)) return false;
    // No question nested inside it and no title in it marked required: a required ask can't hide
    // in a block Northstar leaves alone.
    if (all(entry, `.${C.entry}, ${groupSelector}`).length > 0) return false;
    if (all(entry, `.${C.title}`).some((t) => marked(t))) return false;
    return inside.every((e) => {
      const v = e as AshbyElement & { value?: string; selectedIndex?: number; checked?: boolean };
      if (e.hasAttribute("required")) return false;
      if (tag(e) === "button") return true;
      // Still on its first option, and that option is the empty placeholder: never a real value.
      if (tag(e) === "select") return (v.selectedIndex ?? 0) <= 0 && (v.value ?? "") === "";
      if (tag(e) !== "input") return false;
      if (type(e) === "checkbox") return unchecked(e);
      return TEXT_TYPES.includes(type(e)) && (v.value ?? e.getAttribute("value") ?? "") === "";
    });
  };

  for (const q of all(app, `.${C.entry}, ${groupSelector}`)) {
    const isEntry = has(q, C.entry);
    // A question inside another question is a shape the recordings never showed.
    if (q.parentElement?.closest(`.${C.entry}, ${groupSelector}`)) continue;
    let inside = all(q, ANSWERABLE);
    if (isEntry) {
      // Left alone, never fields: an optional, still blank education block, and a phone entry's
      // unticked texting-consent radios (the entry then reads as its one tel box).
      if (blankEducation(q, inside)) {
        place(inside);
        continue;
      }
      const consent = all(q, `.${C.textingConsent}`).length > 0 ? textingConsent(q) : null;
      // Only under the phone question, as recorded: what is left is its one tel box.
      const rest = consent === null ? [] : inside.filter((e) => !consent.includes(e));
      const [phone] = rest;
      if (
        consent !== null &&
        rest.length === 1 &&
        phone &&
        tag(phone) === "input" &&
        type(phone) === "tel"
      ) {
        place(consent);
        inside = rest;
      }
    }
    const raw = isEntry ? readEntry(q, inside) : readGroup(q, inside);
    if (
      !isEntry &&
      raw?.kind === "radio_group" &&
      !raw.required &&
      /\bvoluntary self-identification\b/i.test(raw.label) &&
      volatileSurveyName.test(inside[0]?.getAttribute("name") ?? "") &&
      inside.every(unchecked)
    ) {
      place(inside);
      continue;
    }
    if (raw !== null) controls.push(raw);
    else if (
      isEntry ||
      !has(q, C.checkboxGroup) ||
      required(groupTitle(q), false) ||
      inside.length === 0 ||
      !inside.every((input) => {
        const name = input.getAttribute("name");
        return (
          tag(input) === "input" &&
          type(input) === "checkbox" &&
          name !== null &&
          name !== "" &&
          named(name) === 1 &&
          unchecked(input)
        );
      })
    )
      unreachable += Math.max(inside.length, 1);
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
