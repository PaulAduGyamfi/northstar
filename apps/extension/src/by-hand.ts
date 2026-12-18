import type { Settings } from "./settings.js";

// The by-hand fill (NS-402, ADR-0048): on a site Paul applies to himself (Google careers,
// Deloitte, Apple's job site since NS-464), "Fill this form" fills fields by their visible
// label from Paul's stored details, never by a field name an adapter knows. Plain logic here; prefill-run.ts routes a pasted code to
// it when the tab is on one of these sites, and popup.ts only wires it to Chrome. It never clicks,
// never submits and never touches a sign-in or check (ADR-0003). Paul sees counts only.

export type ByHandSite = "google" | "deloitte" | "apple";

// A copy of `byHandSite` (packages/domain, by-hand-site.ts), which the extension can't import (no
// bundler). `packages/domain`'s `by-hand-parity.test.ts` loads this file and fails if the two
// disagree: change both together.
const GOOGLE_CAREERS_PATH = /^\/about\/careers\/applications(\/|$)/;

export function byHandSite(url: string): ByHandSite | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "careers.google.com") return "google";
  if (
    (host === "www.google.com" || host === "google.com") &&
    GOOGLE_CAREERS_PATH.test(parsed.pathname)
  )
    return "google";
  if (host === "apply.deloitte.com") return "deloitte";
  if (host === "jobs.apple.com") return "apple";
  return null;
}

// What `POST /applications/by-hand-values` answers (apps/api/src/by-hand.ts).
// Since NS-477 `site` may be `employer`: a Copilot page (a company's own career site, Workday,
// Oracle, Workable), filled only where `fillAt` says, as for a general filler handoff.
export type ByHandValues = {
  applicationId: string;
  site: ByHandSite | "employer";
  fillAt?: { host: string; pathPrefix: string } | null;
  contact: { firstName: string; lastName: string; email: string; phone: string | null } | null;
  answers: { label: string; value: string }[];
  // Since NS-512: Paul's official employment record, for date fields only. An older server sends
  // none.
  positions?: FillPosition[];
};

export type LabelledValue = { label: string; value: string };

// The contact fields' own labels, as forms commonly word them. Only an exact match (after the
// in-page normalizing) fills one.
const CONTACT_LABELS: Record<"first" | "last" | "full" | "email" | "phone", string[]> = {
  // Never a bare "Name", "First" or "Last": a referral or emergency contact field may say that.
  first: ["First name", "Given name", "Legal first name"],
  last: ["Last name", "Family name", "Surname", "Legal last name"],
  full: ["Full name", "Legal name", "Your name", "Your full name"],
  email: ["Email", "Email address", "E-mail", "E-mail address"],
  phone: ["Phone", "Phone number", "Mobile", "Mobile number", "Mobile phone", "Telephone"],
};

// Everything the page may be filled with: the contact under its fixed labels, then the answers.
export function byHandEntries(values: Pick<ByHandValues, "contact" | "answers">): LabelledValue[] {
  const c = values.contact;
  const contact: LabelledValue[] = [];
  if (c !== null) {
    const add = (labels: string[], value: string | null) => {
      if (value) for (const label of labels) contact.push({ label, value });
    };
    add(CONTACT_LABELS.first, c.firstName);
    add(CONTACT_LABELS.last, c.lastName);
    add(CONTACT_LABELS.full, `${c.firstName} ${c.lastName}`);
    add(CONTACT_LABELS.email, c.email);
    add(CONTACT_LABELS.phone, c.phone);
  }
  return [...contact, ...values.answers];
}

// The part of the page fillByLabel touches, so tests can pass plain objects.
export type LabelElement = {
  tagName: string;
  type?: string;
  value: string;
  checked?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  offsetParent?: unknown;
  options?: ArrayLike<{ value: string; text: string; selected: boolean }>;
  labels?: ArrayLike<{ textContent: string | null }> | null;
  getAttribute(name: string): string | null;
  // In a real page: the box's size, so a 1-pixel box a script added is never filled.
  getBoundingClientRect?(): { width: number; height: number };
  dispatchEvent(event: Event): boolean;
};
export type LabelFieldset = {
  querySelector(selector: string): { textContent: string | null } | null;
  querySelectorAll(selector: string): ArrayLike<LabelElement>;
};
export type LabelDocument = {
  querySelectorAll(selector: string): ArrayLike<LabelElement>;
  getElementById(id: string): { textContent: string | null } | null;
  location?: { href: string };
};
// What the fill did: counts, and (NS-512) the boxes it left for Paul by the form's own words,
// present only when there are some.
export type LabelFillResult = {
  filled: number;
  skipped: number;
  moved?: true;
  needsClick?: string[];
};
// One position of Paul's official employment record (NS-512): the employer as he stored it and
// "YYYY-MM" or "YYYY-MM-DD" dates; `end` is null for his current job.
export type FillPosition = { employer: string; start: string; end: string | null };
// Where fillByLabel may act: the tab's host and, on Google's own host, the careers path.
export type ByHandTarget = { host: string; pathPrefix: string };

// The target for a tab byHandSite accepted, or null for any other tab.
export function byHandTarget(tabUrl: string): ByHandTarget | null {
  if (byHandSite(tabUrl) === null) return null;
  const url = new URL(tabUrl);
  // byHandSite reads a trailing dot away; the page reports the host as Chrome shows it.
  const host = url.hostname;
  const bare = host.toLowerCase().replace(/\.+$/, "");
  const pathPrefix =
    bare === "careers.google.com" || bare === "apply.deloitte.com" || bare === "jobs.apple.com"
      ? ""
      : "/about/careers/applications";
  return { host, pathPrefix };
}

// A general filler handoff's labelled values (NS-411, ADR-0051), from `POST /handoffs/package`:
// the first-page answers Paul approved, by the labels the page showed him, and where they may be
// filled (the apply URL's host, and on Ashby's shared host the posting's own path).
export type LabelFill = {
  fill: "by_label";
  fillAt: { host: string; pathPrefix: string };
  contact: { firstName: string; lastName: string; email: string; phone: string | null };
  entries: LabelledValue[];
};

// The answer's shape, checked before anything reads it.
export function looksLikeLabelFill(body: unknown): body is LabelFill {
  if (body === null || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  const at = b.fillAt as Record<string, unknown> | null | undefined;
  const c = b.contact as Record<string, unknown> | null | undefined;
  return (
    b.fill === "by_label" &&
    typeof at === "object" &&
    at !== null &&
    typeof at.host === "string" &&
    at.host !== "" &&
    typeof at.pathPrefix === "string" &&
    typeof c === "object" &&
    c !== null &&
    typeof c.firstName === "string" &&
    typeof c.lastName === "string" &&
    typeof c.email === "string" &&
    (c.phone === null || typeof c.phone === "string") &&
    Array.isArray(b.entries) &&
    b.entries.every(
      (e: unknown) =>
        e !== null &&
        typeof e === "object" &&
        typeof (e as Record<string, unknown>).label === "string" &&
        typeof (e as Record<string, unknown>).value === "string",
    )
  );
}

// The target for a tab on the answer's own site: https on the default port, no credentials, the
// host exactly the one the server named (a trailing dot read away) and, when a path is named, under
// it. Null for any other tab, so nothing is filled there.
export function labelFillTarget(tabUrl: string, fillAt: LabelFill["fillAt"]): ByHandTarget | null {
  let url: URL;
  try {
    url = new URL(tabUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port !== "") return null;
  if (url.username !== "" || url.password !== "") return null;
  const bare = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (bare !== fillAt.host.toLowerCase()) return null;
  const prefix = fillAt.pathPrefix;
  if (prefix !== "" && url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
    return null;
  }
  // The page reports the host as Chrome shows it; fillByLabel checks that again in the page.
  return { host: url.hostname, pathPrefix: prefix };
}

// Everything a labelled fill may type: the contact under its fixed labels, then the answers.
export function labelFillEntries(fill: LabelFill): LabelledValue[] {
  return byHandEntries({ contact: fill.contact, answers: fill.entries });
}

// Runs inside the page (Chrome serialises it, so it uses nothing from this module). Fills a
// visible, enabled text box, text area or list only when its label, normalized, equals one sent
// label; a radio group only through its fieldset's legend, choosing the one radio whose own label
// equals the value. Since NS-512 also:
// - a checkbox only with a sent answer for it (a lone box reading yes, or the one box of a group
//   its legend's answer names), ticked by clicking that box and never unticked; an unanswered box
//   that is required or reads as terms, consent, EEO or marketing is left for Paul (`needsClick`);
// - an ARIA dropdown that is a text box: typed into, then the one option of its own listbox whose
//   text equals the answer is picked; never the highlighted row, never Enter, never a guess;
// - dates from the stored employment record only (`positions`), inside the work-history section
//   whose employer box already holds that employer.
// Never a password, file, hidden field or button, never a box Paul already typed in or a list
// already chosen, never a tiny or see-through box, never a label that maps to two values. Never
// submits and never presses a button or link. With `at`, the page must still be https on that
// host, under that path, or nothing is touched (www.google.com serves far more than careers).
export async function fillByLabel(
  entries: LabelledValue[],
  at: ByHandTarget | null,
  doc: LabelDocument | null = null,
  fieldsetsOf: ((d: LabelDocument) => ArrayLike<LabelFieldset>) | null = null,
  positions: FillPosition[] = [],
): Promise<LabelFillResult> {
  const page = doc ?? (document as unknown as LabelDocument);
  // Whether the page left `at`'s host and path; asked first and again after each wait.
  const moved = () => {
    if (at === null) return false;
    let here: URL | null = null;
    try {
      here = new URL(page.location?.href ?? "");
    } catch {
      here = null;
    }
    const path = here?.pathname ?? "";
    const underPrefix =
      at.pathPrefix === "" || path === at.pathPrefix || path.startsWith(`${at.pathPrefix}/`);
    return (
      here === null ||
      here.protocol !== "https:" ||
      here.port !== "" ||
      here.hostname !== at.host ||
      !underPrefix
    );
  };
  if (moved()) return { filled: 0, skipped: 0, moved: true };
  // Lowercase, NFKC, straight quotes, one space; a trailing required mark, colon, question mark
  // or full stop dropped ("Email address *" equals "Email address").
  const norm = (s: string) => {
    let t = s
      .normalize("NFKC")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    for (;;) {
      const next = t.replace(/(\(required\)|[*:?.])$/, "").trim();
      if (next === t) return t;
      t = next;
    }
  };
  // Each label to its one value; a label sent with two different values is dropped (null).
  const wanted = new Map<string, string | null>();
  for (const e of entries) {
    const key = norm(e.label);
    if (key === "") continue;
    const seen = wanted.get(key);
    if (seen === undefined) wanted.set(key, e.value);
    else if (seen !== e.value) wanted.set(key, null);
  }
  const text = (n: { textContent: string | null } | null) => n?.textContent ?? "";
  // The control's visible label: its <label>s, else aria-labelledby, else aria-label. Never a
  // placeholder or nearby text.
  const labelOf = (el: LabelElement) => {
    const own = Array.from(el.labels ?? [])
      .map(text)
      .join(" ");
    if (own.trim()) return own;
    const by = (el.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => text(page.getElementById(id)))
      .join(" ");
    if (by.trim()) return by;
    return el.getAttribute("aria-label") ?? "";
  };
  const visible = (el: LabelElement) => !el.disabled && !el.hidden && el.offsetParent !== null;
  // A box Paul can really see: not tiny, not transparent, not visibility-hidden. A page script
  // could add hidden boxes labelled with every known question to collect the answers; those stay
  // empty (ADR-0048: only what Paul would type himself).
  const seen = (el: LabelElement) => {
    const box = el.getBoundingClientRect?.();
    if (box && (box.width < 4 || box.height < 4)) return false;
    if (typeof getComputedStyle === "function") {
      const style = getComputedStyle(el as unknown as Element);
      if (style.visibility !== "visible" || Number(style.opacity) < 0.1) return false;
    }
    return true;
  };
  const fire = (el: LabelElement) => {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  // Through the prototype's own setter, as fillForm does, so a framework's tracker hears it.
  const setValue = (el: LabelElement, value: string) => {
    const proto = Object.getPrototypeOf(el) as object | null;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
    if (setter) setter.call(el, value);
    else el.value = value;
  };
  const result: LabelFillResult = { filled: 0, skipped: 0 };
  // The boxes left for Paul, by the form's own words: at most 10, each at most 80 characters, no
  // control characters (the popup shows them as text only).
  const needs: string[] = [];
  const needClick = (label: string) => {
    // Control characters become spaces; format characters (bidi overrides, zero-width) and quotes
    // go, so the page's words can't reorder or close the popup's own sentence around them.
    const words = Array.from(label, (c) => {
      const code = c.codePointAt(0) ?? 0;
      return code < 0x20 || (code >= 0x7f && code <= 0x9f) ? " " : c;
    })
      .join("")
      .replace(/\p{Cf}/gu, "")
      .replace(/["'“”‘’«»]/g, "")
      .replace(/\s+/g, " ");
    const shown = words.trim().slice(0, 80);
    if (shown !== "" && needs.length < 10 && !needs.includes(shown)) needs.push(shown);
  };
  // What the page's own attributes say about a control.
  const role = (el: LabelElement) => (el.getAttribute("role") ?? "").toLowerCase();
  const required = (el: LabelElement) =>
    el.getAttribute("required") !== null || el.getAttribute("aria-required") === "true";
  // A text box that opens a list (Workday, iCIMS, SmartRecruiters typeaheads).
  const isDropdown = (el: LabelElement) =>
    role(el) === "combobox" || (el.getAttribute("aria-haspopup") ?? "") === "listbox";
  // A box no answer may tick on a guess: terms, consent, certifications, signatures, EEO,
  // marketing. Without a sent answer it is Paul's.
  const SENSITIVE =
    /\b(agree|consent|terms|privacy|policy|acknowledg|certif|attest|authori[sz]|signature|sign\b|gender|sex|race|racial|ethnic|hispanic|latin|veteran|disab|orientation|pronoun|marketing|newsletter|text messages?|sms|background check)/;
  // A sign-in or human check (ADR-0003): never filled, ticked or picked, whatever was sent.
  const CHALLENGE =
    /\b(robot|captcha|are you (a )?human|human verification|verification code|security code|one[- ]time|passcode|mfa|two[- ]factor|2fa|authenticat)/;
  const challenge = (el: LabelElement) => CHALLENGE.test(norm(labelOf(el)));
  const YES = ["yes", "true", "checked", "i agree", "agree"];
  const NO = ["no", "false", "unchecked"];
  // A fieldset's own checkboxes: those whose closest fieldset is this one (a fieldset wrapping a
  // whole section doesn't make its lone boxes a group).
  const closestSet = (el: LabelElement) =>
    (el as unknown as { closest?: (s: string) => unknown }).closest?.("fieldset");
  const ownBoxes = (set: LabelFieldset) =>
    Array.from(set.querySelectorAll('input[type="checkbox"]')).filter((b) => {
      if ((b.type ?? "").toLowerCase() !== "checkbox") return false;
      const own = closestSet(b);
      return own === undefined || own === set;
    });
  // A checkbox's group: its closest fieldset, when that holds two or more of its own boxes and its
  // legend has a sent answer. Without one, a fieldset may only wrap a section, so each box is
  // decided (or left for Paul) by its own label.
  const groupOf = (el: LabelElement) => {
    const set = closestSet(el) as LabelFieldset | null | undefined;
    if (!set || ownBoxes(set).length < 2) return null;
    return wanted.has(norm(text(set.querySelector("legend")))) ? set : null;
  };
  // Ticks a box by clicking it, as a person would, so the page's own handlers hear it; the box
  // itself, never a label, button or link. True when it reads ticked afterwards.
  const tick = (el: LabelElement) => {
    const press = (el as unknown as { click?: () => void }).click;
    if (typeof press === "function") press.call(el);
    else {
      el.checked = true;
      fire(el);
    }
    return el.checked === true;
  };
  const dropdowns: LabelElement[] = [];
  const TEXT_TYPES = ["", "text", "email", "tel", "url", "number", "search"];
  for (const el of Array.from(page.querySelectorAll("input, textarea, select"))) {
    const tag = el.tagName.toLowerCase();
    const type = (el.type ?? "").toLowerCase();
    if (!visible(el) || !seen(el) || challenge(el)) continue;
    if (tag === "input" && type === "checkbox") {
      // A group's boxes are decided by its legend, below.
      if (groupOf(el) !== null) continue;
      const label = labelOf(el);
      const value = wanted.get(norm(label));
      if (value === undefined) {
        if (required(el) || SENSITIVE.test(norm(label))) needClick(label);
        continue;
      }
      const answer = value === null ? "" : norm(value);
      if (YES.includes(answer)) {
        if (el.checked) continue;
        if (tick(el)) result.filled++;
        else needClick(label);
      } else if (!NO.includes(answer)) {
        result.skipped++;
      }
      // A no leaves the box as it is: never untick what Paul or the site ticked.
      continue;
    }
    if (tag === "input" && isDropdown(el) && TEXT_TYPES.includes(type)) {
      dropdowns.push(el);
      continue;
    }
    const isText = (tag === "input" && TEXT_TYPES.includes(type)) || tag === "textarea";
    if (!isText && tag !== "select") continue;
    const value = wanted.get(norm(labelOf(el)));
    if (value === undefined) continue;
    if (value === null) {
      result.skipped++;
      continue;
    }
    if (tag === "select") {
      // A choice Paul or the site already made stays: only a list still on its empty option.
      if (el.value !== "") {
        result.skipped++;
        continue;
      }
      const options = Array.from(el.options ?? []);
      const hits = options.filter((o) => o.value === value || norm(o.text) === norm(value));
      if (hits.length !== 1) {
        result.skipped++;
        continue;
      }
      for (const o of options) o.selected = o === hits[0];
      fire(el);
      result.filled++;
      continue;
    }
    // Paul's own typing (or the site's) stays as it is.
    if (el.value !== "") {
      result.skipped++;
      continue;
    }
    setValue(el, value);
    fire(el);
    result.filled++;
  }
  // A dropdown that isn't a text box (a button or div that opens a list) would need a press:
  // with an answer it is Paul's.
  for (const el of Array.from(
    page.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]'),
  )) {
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") continue;
    if (!isDropdown(el) || !visible(el) || !seen(el)) continue;
    const label = labelOf(el);
    if (wanted.get(norm(label)) !== undefined) needClick(label);
  }
  // Radio groups and checkbox groups: the fieldset's legend is the question, each box's own
  // label a choice.
  const sets = fieldsetsOf
    ? fieldsetsOf(page)
    : (page.querySelectorAll("fieldset") as unknown as ArrayLike<LabelFieldset>);
  for (const set of Array.from(sets)) {
    const legend = text(set.querySelector("legend"));
    if (CHALLENGE.test(norm(legend))) continue;
    const value = wanted.get(norm(legend));
    const boxes = ownBoxes(set);
    if (boxes.length >= 2) {
      const shown = boxes.filter((b) => visible(b) && seen(b));
      if (value === undefined) {
        if (shown.length > 0 && (shown.some(required) || SENSITIVE.test(norm(legend))))
          needClick(legend);
        continue;
      }
      const hits =
        value === null
          ? []
          : shown.filter((b) => !challenge(b) && norm(labelOf(b)) === norm(value));
      if (hits.length !== 1 || boxes.some((b) => b.checked)) {
        result.skipped++;
        continue;
      }
      if (tick(hits[0] as LabelElement)) result.filled++;
      else needClick(legend);
      continue;
    }
    if (value === undefined) continue;
    const radios = Array.from(set.querySelectorAll('input[type="radio"]')).filter(visible);
    const hits = value === null ? [] : radios.filter((r) => norm(labelOf(r)) === norm(value));
    if (hits.length !== 1 || radios.some((r) => r.checked)) {
      result.skipped++;
      continue;
    }
    const pick = hits[0] as LabelElement;
    pick.checked = true;
    fire(pick);
    result.filled++;
  }
  // ARIA dropdowns that are text boxes: type the answer, then pick the one option of the box's
  // own listbox whose text equals it. Never Enter, never the highlighted row.
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const mouse = (el: unknown, type: string) =>
    (el as LabelElement).dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, view: window }),
    );
  type Opt = LabelElement & {
    textContent: string | null;
    querySelector(s: string): unknown;
  };
  // The listboxes the box names (aria-controls, else aria-owns): never one found anywhere else.
  const listOf = (el: LabelElement) =>
    (el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => page.getElementById(id) as unknown as LabelFieldset | null)
      .filter((n): n is LabelFieldset => n !== null);
  const optionsOf = (el: LabelElement) =>
    listOf(el).flatMap(
      (list) =>
        Array.from(list.querySelectorAll('[role="option"]')).filter(
          (o) => !o.hidden && o.getAttribute("aria-disabled") !== "true" && seen(o),
        ) as Opt[],
    );
  // All dropdowns together wait at most 5 seconds, so a page can't hold the popup.
  const deadline = Date.now() + 5000;
  for (const el of dropdowns) {
    const label = labelOf(el);
    const value = wanted.get(norm(label));
    if (value === undefined) continue;
    if (value === null || el.value !== "") {
      result.skipped++;
      continue;
    }
    const focusable = el as unknown as { focus?: () => void; blur?: () => void };
    focusable.focus?.();
    setValue(el, value);
    fire(el);
    // The list may come after the page asks its server: up to 2 seconds for one equal option.
    let hits: Opt[] = [];
    for (let waited = 0; waited <= 2000 && Date.now() < deadline; waited += 50) {
      hits = optionsOf(el).filter((o) => norm(o.textContent ?? "") === norm(value));
      if (hits.length > 0) break;
      await wait(50);
    }
    // The page moved during the wait: nothing more is touched.
    if (moved()) {
      setValue(el, "");
      fire(el);
      if (needs.length > 0) result.needsClick = needs;
      return { ...result, moved: true };
    }
    const pick = hits[0];
    // A synthetic click still runs the default action of a link, button or label around the
    // target: an option that is, holds or sits inside one (or any form control) is never pressed.
    const PRESSABLE =
      'a, button, label, summary, input, select, textarea, [href], [role="button"], [role="link"]';
    const plain =
      pick !== undefined &&
      !(pick as unknown as { closest(s: string): unknown }).closest(PRESSABLE) &&
      !pick.querySelector(PRESSABLE);
    // The box already holds the typed words, so they prove nothing: the page must have taken the
    // pick (the option marked selected, or the list closed around it with the box still holding
    // the answer). Read right after the click, before the blur, since many pages empty their list
    // when the box loses focus whether or not a row was picked.
    let taken = false;
    if (hits.length === 1 && plain) {
      mouse(pick, "mousedown");
      mouse(pick, "mouseup");
      mouse(pick, "click");
      await wait(0);
      taken =
        pick?.getAttribute("aria-selected") === "true" ||
        ((pick as unknown as { isConnected?: boolean } | undefined)?.isConnected === false &&
          norm(el.value) === norm(value));
    }
    if (focusable.blur) focusable.blur();
    else el.dispatchEvent(new Event("blur"));
    const held = hits.length === 1 && plain && taken;
    if (held) {
      result.filled++;
      continue;
    }
    // Nothing settled: the typed words go, and the box is Paul's.
    setValue(el, "");
    fire(el);
    needClick(label);
  }
  // Dates from the stored employment record only, inside the section whose employer box already
  // holds that employer (typed by Paul or the site), so a date never lands in another job's row.
  type Box = LabelElement & {
    parentElement?: Box | null;
    querySelectorAll?: (s: string) => ArrayLike<LabelElement>;
  };
  const EMPLOYER = ["company", "company name", "employer", "employer name", "organization"];
  // Boxes that name another kind of row (education) whose dates aren't a job's.
  const OTHER_ROW = /\b(school|institution|university|college|degree|field of study|major)\b/;
  const START = ["start date", "from", "date from", "from date", "start"];
  const END = ["end date", "to", "date to", "to date", "end"];
  const MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ];
  const all = (root: Box, sel: string) => Array.from(root.querySelectorAll?.(sel) ?? []) as Box[];
  const employerBoxes = (root: Box) =>
    all(root, "input").filter(
      (b) => (b.type ?? "text") === "text" && EMPLOYER.includes(norm(labelOf(b))),
    );
  // "YYYY-MM" or "YYYY-MM-DD" only; anything else fills nothing.
  const parts = (d: string) => {
    const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(d);
    return m ? { year: m[1] as string, month: Number(m[2]), day: m[3] ?? null } : null;
  };
  // The section's start (or end) controls: date or month boxes labelled so, and fieldsets or groups
  // labelled so holding exactly one Month and one Year.
  const dateBoxes = (section: Box, words: string[]) =>
    all(section, 'input[type="date"], input[type="month"]').filter(
      (b) => visible(b) && seen(b) && words.includes(norm(labelOf(b))),
    );
  const dateGroups = (section: Box, words: string[]) =>
    all(section, 'fieldset, [role="group"]').flatMap((g) => {
      const groupLabel =
        g.tagName.toLowerCase() === "fieldset"
          ? text((g as unknown as LabelFieldset).querySelector("legend"))
          : labelOf(g);
      if (!words.includes(norm(groupLabel))) return [];
      const pieces = all(g, "select, input").filter((b) => visible(b) && seen(b));
      const month = pieces.filter((b) => norm(labelOf(b)) === "month");
      const year = pieces.filter((b) => norm(labelOf(b)) === "year");
      return month.length === 1 && year.length === 1
        ? [{ month: month[0] as Box, year: year[0] as Box }]
        : [];
    });
  const fillDate = (section: Box, words: string[], date: string) => {
    const when = parts(date);
    if (when === null) return;
    const mm = String(when.month).padStart(2, "0");
    const singles = dateBoxes(section, words);
    const groups = dateGroups(section, words);
    // Exactly one place for this date in the section, or none is filled.
    if (singles.length + groups.length > 1) {
      result.skipped++;
      return;
    }
    // A single date or month box labelled start or end.
    for (const b of singles) {
      const full = b.type === "date" ? (when.day ? `${when.year}-${mm}-${when.day}` : null) : null;
      const value = b.type === "month" ? `${when.year}-${mm}` : full;
      if (value === null || b.value !== "") {
        result.skipped++;
        continue;
      }
      setValue(b, value);
      fire(b);
      result.filled++;
    }
    // Split Month and Year inside a fieldset or group labelled start or end.
    for (const { month, year } of groups) {
      const set = (b: Box, accepts: (o: { value: string; text: string }) => boolean, v: string) => {
        if (b.value !== "") {
          result.skipped++;
          return;
        }
        if (b.tagName.toLowerCase() === "select") {
          const options = Array.from(b.options ?? []);
          const hits = options.filter(accepts);
          if (hits.length !== 1) {
            result.skipped++;
            return;
          }
          for (const o of options) o.selected = o === hits[0];
        } else setValue(b, v);
        fire(b);
        result.filled++;
      };
      const name = MONTHS[when.month - 1] ?? "";
      set(
        month,
        (o) =>
          [String(when.month), mm].includes(o.value.trim()) ||
          [String(when.month), mm, name, name.slice(0, 3)].includes(norm(o.text)),
        mm,
      );
      set(year, (o) => o.value.trim() === when.year || norm(o.text) === when.year, when.year);
    }
  };
  // Filled employer boxes Paul can see. More of them than stored jobs means a page guessing
  // employers to learn which one gets dates: then no date is filled at all.
  const named = employerBoxes(page as unknown as Box).filter(
    (b) => visible(b) && seen(b) && b.value !== "",
  );
  for (const box of named.length > positions.length ? [] : named) {
    const matches = positions.filter((p) => norm(p.employer) === norm(box.value));
    if (matches.length !== 1) continue;
    const job = matches[0] as FillPosition;
    // The smallest ancestor holding only this employer box and some date control: the job's row.
    let section: Box | null = null;
    let node = box.parentElement ?? null;
    for (let depth = 0; node && depth < 12; depth++) {
      if (employerBoxes(node).length !== 1) break;
      const dated = [START, END].some(
        (w) => dateBoxes(node as Box, w).length + dateGroups(node as Box, w).length > 0,
      );
      if (dated) {
        section = node;
        break;
      }
      if (["form", "body"].includes(node.tagName.toLowerCase())) break;
      node = node.parentElement ?? null;
    }
    // A row that also holds a school's box is not only this job's: its dates may be the school's.
    if (section === null || all(section, "input").some((b) => OTHER_ROW.test(norm(labelOf(b)))))
      continue;
    fillDate(section, START, job.start);
    // A current job's end is left empty.
    if (job.end !== null) fillDate(section, END, job.end);
  }
  if (needs.length > 0) result.needsClick = needs;
  return result;
}

// How long the popup waits for the values (RES-005): two reads and an event write.
export const VALUES_TIMEOUT_MS = 30_000;

function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
  return controller.signal;
}

// The read: the extension's own token and the one-time code's grant, sent once, never stored.
export function valuesRequest(
  settings: Settings,
  applicationId: string,
  grant: string,
): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/applications/by-hand-values`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify({ applicationId, grant }),
      signal: timeoutSignal(VALUES_TIMEOUT_MS),
    },
  };
}

// The answer's shape, checked before anything reads it.
export function looksLikeValues(body: unknown): body is ByHandValues {
  if (body === null || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  const c = b.contact as Record<string, unknown> | null | undefined;
  const contactOk =
    c === null ||
    (typeof c === "object" &&
      c !== undefined &&
      typeof c.firstName === "string" &&
      typeof c.lastName === "string" &&
      typeof c.email === "string" &&
      (c.phone === null || typeof c.phone === "string"));
  const at = b.fillAt as Record<string, unknown> | null | undefined;
  // A Copilot page must say where it may be filled; a by-hand site never does.
  const siteOk =
    b.site === "employer"
      ? typeof at === "object" &&
        at !== null &&
        typeof at.host === "string" &&
        at.host !== "" &&
        typeof at.pathPrefix === "string"
      : (b.site === "google" || b.site === "deloitte" || b.site === "apple") &&
        (at === null || at === undefined);
  // Each position an employer and "YYYY-MM" or "YYYY-MM-DD" dates; a current one has no end.
  const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
  const positionsOk =
    b.positions === undefined ||
    (Array.isArray(b.positions) &&
      b.positions.every((p: unknown) => {
        if (p === null || typeof p !== "object") return false;
        const q = p as Record<string, unknown>;
        return (
          typeof q.employer === "string" &&
          typeof q.start === "string" &&
          DATE.test(q.start) &&
          (q.end === null || (typeof q.end === "string" && DATE.test(q.end)))
        );
      }));
  return (
    siteOk &&
    contactOk &&
    positionsOk &&
    Array.isArray(b.answers) &&
    b.answers.every(
      (a: unknown) =>
        a !== null &&
        typeof a === "object" &&
        typeof (a as Record<string, unknown>).label === "string" &&
        typeof (a as Record<string, unknown>).value === "string",
    )
  );
}

const MESSAGES: Record<string, string> = {
  grant_invalid:
    "That code has expired or was already used. Get a new one from the application's page in Northstar.",
  not_found: "Northstar doesn't know that code. Get a new one from the application's page.",
  not_by_hand: "That application isn't waiting for you to apply on the job site.",
  prefill_unrecorded: "Northstar couldn't record the fill, so nothing was filled. Try again.",
  wrong_site: "This tab isn't on that job's site, so nothing was filled.",
  moved: "This tab moved to another site, so nothing was filled.",
  moved_partway:
    "This tab moved to another page while Northstar was filling it, so it stopped. Check the form before you submit it.",
};

export function byHandMessage(code: string): string {
  return MESSAGES[code] ?? "Northstar couldn't fill this form.";
}

// Counts, the boxes left for Paul by the form's own words (NS-512), and that submitting is his.
export function byHandFilledMessage(result: LabelFillResult): string {
  const needs = result.needsClick ?? [];
  const yours =
    needs.length === 0 ? "" : ` Needs your click: ${needs.map((n) => `"${n}"`).join(", ")}.`;
  if (result.filled === 0)
    return `Northstar found no questions here it knows the answer to.${yours} Fill the form yourself.`;
  const skipped = result.skipped === 0 ? "" : ` ${result.skipped} couldn't be filled.`;
  return `Filled ${result.filled} fields.${skipped}${yours} Check the form, then submit it yourself.`;
}
