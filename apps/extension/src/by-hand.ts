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
export type LabelFillResult = { filled: number; skipped: number; moved?: true };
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
// equals the value. Never a password, file, hidden field, button or checkbox, never a box Paul
// already typed in or a list already chosen, never a tiny or see-through box, never a label that
// maps to two values. Fires input and change; never clicks
// or submits. With `at`, the page must still be https on that host, under that path, or nothing
// is touched (www.google.com serves far more than careers).
export function fillByLabel(
  entries: LabelledValue[],
  at: ByHandTarget | null,
  doc: LabelDocument | null = null,
  fieldsetsOf: ((d: LabelDocument) => ArrayLike<LabelFieldset>) | null = null,
): LabelFillResult {
  const page = doc ?? (document as unknown as LabelDocument);
  if (at !== null) {
    let here: URL | null = null;
    try {
      here = new URL(page.location?.href ?? "");
    } catch {
      here = null;
    }
    const path = here?.pathname ?? "";
    const underPrefix =
      at.pathPrefix === "" || path === at.pathPrefix || path.startsWith(`${at.pathPrefix}/`);
    if (
      here === null ||
      here.protocol !== "https:" ||
      here.port !== "" ||
      here.hostname !== at.host ||
      !underPrefix
    )
      return { filled: 0, skipped: 0, moved: true };
  }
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
  const TEXT_TYPES = ["", "text", "email", "tel", "url", "number", "search"];
  const result: LabelFillResult = { filled: 0, skipped: 0 };
  for (const el of Array.from(page.querySelectorAll("input, textarea, select"))) {
    const tag = el.tagName.toLowerCase();
    const type = (el.type ?? "").toLowerCase();
    if (!visible(el) || !seen(el)) continue;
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
    // Through the prototype's own setter, as fillForm does, so a framework's tracker hears it.
    const proto = Object.getPrototypeOf(el) as object | null;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
    if (setter) setter.call(el, value);
    else el.value = value;
    fire(el);
    result.filled++;
  }
  // Radio groups: the fieldset's legend is the question, each radio's own label a choice.
  const sets = fieldsetsOf
    ? fieldsetsOf(page)
    : (page.querySelectorAll("fieldset") as unknown as ArrayLike<LabelFieldset>);
  for (const set of Array.from(sets)) {
    const value = wanted.get(norm(text(set.querySelector("legend"))));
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
  return (
    siteOk &&
    contactOk &&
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
};

export function byHandMessage(code: string): string {
  return MESSAGES[code] ?? "Northstar couldn't fill this form.";
}

// Counts only, and that submitting is Paul's.
export function byHandFilledMessage(result: LabelFillResult): string {
  if (result.filled === 0)
    return "Northstar found no questions here it knows the answer to. Fill the form yourself.";
  const skipped = result.skipped === 0 ? "" : ` ${result.skipped} couldn't be filled.`;
  return `Filled ${result.filled} fields.${skipped} Check the form, then submit it yourself.`;
}
