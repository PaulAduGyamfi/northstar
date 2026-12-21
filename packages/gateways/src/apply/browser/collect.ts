import type { Challenge, FormField } from "../driver.js";

// Reading an application page (NS-142). `collectPage` and `chooseOptions` run INSIDE the page
// (Playwright's `page.evaluate` sends their source), so each is one self-contained function: no
// imports, no helpers outside its own body. They are written against the small DOM shape below,
// so their tests run in Node on plain objects. `toFields` and `challengeOf` are plain code over
// what `collectPage` returns. The markers are hand-written and must be checked against recorded
// pages (the rest of #76).

// The few DOM members the in-page functions touch.
export type DomElement = {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  // A select's options.
  options?: ArrayLike<{ text: string; value: string }>;
  // A radio's or checkbox's labels.
  labels?: ArrayLike<{ textContent: string | null }> | null;
  checked?: boolean;
  value?: string;
  click?(): void;
  // For react-select comboboxes (NS-316): the option list's options, the displayed value's text,
  // and the way up to the control that shows it.
  getElementsByTagName?(name: string): ArrayLike<DomElement>;
  textContent?: string | null;
  parentElement?: DomElement | null;
  // An element's own child elements (NS-468: a Lever question block's label).
  children?: ArrayLike<DomElement>;
  // In-browser geometry, used to tell a visible reCAPTCHA challenge popup from a pre-mounted
  // hidden or offscreen bframe.
  getBoundingClientRect?(): {
    width: number;
    height: number;
    top: number;
    left: number;
    right: number;
    bottom: number;
  };
};
// `getElementsByTagName` finds the form's descendants: the same buttons the driver's click locator
// searches (a CSS search inside the form), which `elements` may not be (a `form="…"` attribute
// moves a button in or out of `elements` without moving it in the page).
export type DomForm = {
  elements: ArrayLike<DomElement>;
  // The form's own attributes (its method, NS-316).
  getAttribute?(name: string): string | null;
  getElementsByTagName(name: string): ArrayLike<DomElement>;
};
export type DomDocument = {
  title: string;
  forms: ArrayLike<DomForm>;
  getElementsByTagName(name: string): ArrayLike<DomElement>;
  body: { textContent: string | null } | null;
  // A combobox's option list, named by its `aria-controls` (NS-316).
  getElementById?(id: string): DomElement | null;
};

// The page's own `document` when the function runs in the browser. Tests pass a plain object.
declare const document: DomDocument;

// One control of a form, as the page shows it. `name` is its key: the form's own field name, or,
// for a control with no name, its id (NS-316: Greenhouse's current board has ids and no names).
export type RawControl = {
  tag: string;
  type: string;
  name: string;
  by: "name" | "id";
  required: boolean;
  // A select's option labels, or a radio's / checkbox's own label.
  options: string[];
};

// What `challengeOf` decides from. Counts and flags only: never page text.
export type ChallengeSignals = {
  visibleCaptcha: boolean;
  cloudflareInterstitial: boolean;
  passwordFields: number;
  oneTimeCode: boolean;
  signUpWords: boolean;
};

// What else a form holds that the driver can't fill or press safely (NS-255, from recorded
// Greenhouse and Lever forms). Counts and flags only.
export type FormFacts = {
  // Answerable controls (not hidden, not a button) with neither a name nor an id, so the driver
  // can't find them (NS-316: by id when there is no name). A react-select required stand-in right
  // after a required combobox isn't one: it holds no answer of its own.
  unnamedFields: number;
  // react-select style dropdowns (role="combobox") the driver can't fill: no name or id to find
  // them by, or not an input to type into.
  comboboxes: number;
  // Controls the driver would find by id but whose id isn't one control's alone: another control
  // has the same id, or another's name is that id. Filling one could land in the other.
  ambiguousIds: number;
  // Every control `SUBMIT_SELECTOR` would match, in order.
  submits: { hidden: boolean; captcha: boolean }[];
  // A `method="get"` form: a native submit would put the answers in the URL (NS-316).
  getMethod: boolean;
  // Submit controls that override the form's method or target (`formmethod`, `formaction`,
  // `formtarget`, `formenctype`): the form's own method no longer says how it is sent.
  submitOverrides: number;
  // Lever's visible "Submit application" (NS-467, its 2026-11-27 recording): a shown
  // `button[type="button"]` with id `btn-submit` and exactly those words. Its own script runs the
  // invisible hCaptcha and then presses the hidden captcha submit. Counted; the general driver uses
  // it only on Lever's host and only when that hidden button is the form's one submit.
  leverSubmits?: number;
};

export type CollectedPage = {
  forms: RawControl[][];
  // One per form, in the same order.
  facts: FormFacts[];
  signals: ChallengeSignals;
};

// Runs in the page. `doc` is only for tests: in the browser it is undefined and `document` is used.
// The generic driver needs only form facts, control types and challenge signals from this
// pass. Its own reader collects and validates the full option lists, with country limits.
export function collectPage(mode: null | "facts", doc?: DomDocument): CollectedPage {
  const d = doc ?? document;
  const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
  const forms: RawControl[][] = [];
  const facts: FormFacts[] = [];
  // Hidden from sight: an attribute, a hiding class or an inline style (NS-255). Attributes only:
  // hiding by an ancestor or a stylesheet isn't seen here (Playwright's click then waits on a
  // display:none button and times out, a handoff), and opacity or off-screen placement isn't.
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
  // A frame served by DataDome's challenge host or one of its subdomains, over https (a
  // protocol-relative src resolves against an https base). An address that doesn't parse is none.
  const isBotCheckFrame = (src: string | null): boolean => {
    if (!src) return false;
    try {
      const url = new URL(src, "https://page.invalid/");
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      return (
        url.protocol === "https:" &&
        (host === "captcha-delivery.com" || host.endsWith(".captcha-delivery.com"))
      );
    } catch {
      return false;
    }
  };
  // A frame hCaptcha serves itself, over https on its own hosts (NS-467), by the parsed host.
  const isHcaptchaFrame = (src: string | null): boolean => {
    if (!src) return false;
    try {
      const url = new URL(src, "https://page.invalid/");
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      return (
        url.protocol === "https:" && (host === "hcaptcha.com" || host.endsWith(".hcaptcha.com"))
      );
    } catch {
      return false;
    }
  };
  // Google reCAPTCHA's interactive challenge modal frame (bframe, never the invisible badge
  // anchor frame), over https on Google's own reCAPTCHA hosts.
  const isRecaptchaChallengeFrame = (src: string | null): boolean => {
    if (!src) return false;
    try {
      const url = new URL(src, "https://page.invalid/");
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      return (
        url.protocol === "https:" &&
        (host === "www.google.com" ||
          host === "google.com" ||
          host === "www.recaptcha.net" ||
          host === "recaptcha.net") &&
        /^\/recaptcha\/(api2|enterprise)\/bframe(\/|$)/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  };
  // Whether a challenge frame is actually shown to the user: invisible reCAPTCHA pre-mounts a
  // hidden or offscreen bframe container on load and flips it visible only when challenging.
  const isFrameVisible = (el: DomElement): boolean => {
    const win =
      typeof globalThis === "object" && globalThis !== null
        ? (globalThis as {
            getComputedStyle?: (node: unknown) => {
              display?: string;
              visibility?: string;
              opacity?: string;
            };
            innerWidth?: number;
            innerHeight?: number;
          })
        : null;
    for (let cur: DomElement | null | undefined = el; cur; cur = cur.parentElement) {
      if (isHidden(cur)) return false;
      const style = clean(cur.getAttribute("style")).toLowerCase().replace(/\s/g, "");
      if (/(?:^|;)opacity:0(?:[^.\d]|$)/.test(style)) return false;
      if (typeof win?.getComputedStyle === "function") {
        try {
          const cs = win.getComputedStyle(cur);
          if (
            cs.display === "none" ||
            cs.visibility === "hidden" ||
            cs.visibility === "collapse" ||
            Number.parseFloat(cs.opacity ?? "1") === 0
          ) {
            return false;
          }
        } catch {
          // A plain test element isn't a real DOM Element; rely on attribute checks.
        }
      }
    }
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return false;
      if (
        typeof win?.innerWidth === "number" &&
        typeof win?.innerHeight === "number" &&
        win.innerWidth > 0 &&
        win.innerHeight > 0 &&
        (rect.bottom <= 0 ||
          rect.right <= 0 ||
          rect.top >= win.innerHeight ||
          rect.left >= win.innerWidth)
      ) {
        return false;
      }
    }
    return true;
  };
  // Tied to a CAPTCHA: the word in its id, class or callback, or a site key.
  const isCaptcha = (el: DomElement): boolean =>
    /captcha/i.test(
      `${el.getAttribute("id") ?? ""} ${el.getAttribute("class") ?? ""} ${el.getAttribute("data-callback") ?? ""}`,
    ) || el.hasAttribute("data-sitekey");
  for (let f = 0; f < d.forms.length; f++) {
    const form = d.forms[f];
    if (!form) continue;
    const controls: RawControl[] = [];
    const fact: FormFacts = {
      unnamedFields: 0,
      comboboxes: 0,
      ambiguousIds: 0,
      submits: [],
      submitOverrides: 0,
      leverSubmits: 0,
      // No method attribute means GET too, in HTML.
      getMethod: clean(form.getAttribute?.("method") ?? "get").toLowerCase() !== "post",
    };
    // Every name and every id in the form, to find ids that aren't one control's alone.
    const names: string[] = [];
    const ids: string[] = [];
    for (let i = 0; i < form.elements.length; i++) {
      const el = form.elements[i];
      if (!el) continue;
      const n = el.getAttribute("name");
      const id = el.getAttribute("id");
      if (n) names.push(n);
      if (id) ids.push(id);
    }
    // Whether the previous element was a required combobox whose stand-in hasn't come yet.
    let standInDue = false;
    for (let i = 0; i < form.elements.length; i++) {
      const el = form.elements[i];
      if (!el) continue;
      const tag = el.tagName.toLowerCase();
      const rawType = clean(el.getAttribute("type")).toLowerCase();
      const combobox = el.getAttribute("role") === "combobox";
      const name = el.getAttribute("name");
      const id = el.getAttribute("id");
      const answerable =
        tag === "select" ||
        tag === "textarea" ||
        (tag === "input" && !["hidden", "submit", "button", "reset", "image"].includes(rawType));
      const afterRequiredCombobox = standInDue;
      // react-select puts its own clear and indicator buttons (type="button") between the
      // combobox and its stand-in (the recorded board, NS-316): only those may come between.
      if (!(tag === "button" && rawType === "button")) standInDue = false;
      // Only an input can be typed into: a combobox on any other element (a button, a div made
      // focusable) can't be filled, so it refuses like an unfindable one.
      if (combobox && tag !== "input") {
        fact.comboboxes++;
        continue;
      }
      if (!name && !id) {
        // react-select's required stand-in (`RequiredInput`): an input with no name, id or type,
        // kept out of reach (tabindex -1 or aria-hidden), after a required combobox with only
        // type="button" buttons between, at most one per combobox. It takes the combobox's value
        // itself and holds no answer.
        const outOfReach =
          el.getAttribute("tabindex") === "-1" || el.getAttribute("aria-hidden") === "true";
        if (afterRequiredCombobox && tag === "input" && rawType === "" && outOfReach) continue;
        if (combobox) fact.comboboxes++;
        if (answerable) fact.unnamedFields++;
        continue;
      }
      const required = el.hasAttribute("required") || el.getAttribute("aria-required") === "true";
      if (combobox) standInDue = required;
      // By name when it has one; else by id, and only for a control an id alone finds safely:
      // a radio or checkbox is a group only its name ties together.
      const by: "name" | "id" = name ? "name" : "id";
      const key = (name || id) as string;
      if (by === "id") {
        if (rawType === "radio" || rawType === "checkbox") {
          if (answerable) fact.unnamedFields++;
          continue;
        }
        if (ids.filter((x) => x === key).length !== 1 || names.includes(key)) {
          if (answerable) fact.ambiguousIds++;
          continue;
        }
      }
      // A combobox is its own kind: its options show only once it is opened, so it has none here.
      const type = combobox ? "combobox" : rawType || (tag === "input" ? "text" : tag);
      const options: string[] = [];
      if (mode !== "facts" && tag === "select" && el.options) {
        for (let o = 0; o < el.options.length; o++) {
          const opt = el.options[o];
          // An empty value is the "Please select" placeholder, not a choice.
          if (opt && opt.value !== "") options.push(clean(opt.text));
        }
      } else if (mode !== "facts" && (type === "radio" || type === "checkbox")) {
        const label = el.labels && el.labels.length > 0 ? el.labels[0]?.textContent : null;
        options.push(clean(label) || clean(el.getAttribute("value")));
      }
      controls.push({ tag, type, name: key, by, required, options });
    }
    // Submit candidates from the form's descendants, the place the driver's click locator searches,
    // so the button judged here is the button that would be pressed. At least SUBMIT_SELECTOR's set
    // (button[type=submit], input[type=submit], a button with no type), conservatively: an empty
    // type counts too, which can only refuse more.
    for (const tagName of ["button", "input"]) {
      const found = form.getElementsByTagName(tagName);
      for (let i = 0; i < found.length; i++) {
        const el = found[i];
        if (!el) continue;
        const type = clean(el.getAttribute("type")).toLowerCase();
        if (tagName === "button" ? type === "submit" || type === "" : type === "submit") {
          fact.submits.push({ hidden: isHidden(el), captcha: isCaptcha(el) });
          const overrides = ["formmethod", "formaction", "formtarget", "formenctype"];
          if (overrides.some((a) => el.hasAttribute(a))) fact.submitOverrides++;
        }
        if (
          tagName === "button" &&
          type === "button" &&
          el.getAttribute("id") === "btn-submit" &&
          !isHidden(el) &&
          clean(el.textContent) === "Submit application"
        ) {
          fact.leverSubmits = (fact.leverSubmits ?? 0) + 1;
        }
      }
    }
    forms.push(controls);
    facts.push(fact);
  }
  const all = d.getElementsByTagName("*");
  let visibleCaptcha = false;
  // hCaptcha (NS-467): its widget counts as a check, unless the page has hCaptcha's own frames and
  // none of them is shown (invisible hCaptcha, as Lever runs it, puts nothing in front of a person
  // until it opens a puzzle, which shows a frame). A widget with no frames still counts.
  let hcaptchaWidget = false;
  let hcaptchaFrames = 0;
  let hcaptchaShown = 0;
  let cloudflareInterstitial = /^just a moment/i.test(clean(d.title));
  let passwordFields = 0;
  let oneTimeCode = false;
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (!el) continue;
    const classes = ` ${clean(el.getAttribute("class"))} `;
    const invisible = el.getAttribute("data-size") === "invisible";
    // A widget Paul would have to solve. Invisible reCAPTCHA shows nothing to solve. hCaptcha's
    // size attribute can't be trusted (Lever sets it by script, NS-255), so it is judged by its
    // frames instead (below, NS-467).
    if (classes.includes(" g-recaptcha ") && !invisible) visibleCaptcha = true;
    if (classes.includes(" h-captcha ")) hcaptchaWidget = true;
    if (classes.includes(" cf-turnstile ")) visibleCaptcha = true;
    // DataDome's bot check (#794 item 6: SmartRecruiters' one-click flow, many career sites): its
    // challenge and device check show in a frame from captcha-delivery.com. Its script loads on
    // ordinary protected pages too, so only the frame counts, by its parsed host, never a substring.
    // A hidden frame counts too, on purpose (as hCaptcha does): a handoff is the safe side.
    if (el.tagName.toLowerCase() === "iframe") {
      const src = el.getAttribute("src");
      if (isBotCheckFrame(src) || (isRecaptchaChallengeFrame(src) && isFrameVisible(el))) {
        visibleCaptcha = true;
      }
      if (isHcaptchaFrame(src)) {
        hcaptchaFrames++;
        if (isFrameVisible(el)) hcaptchaShown++;
      }
    }
    const id = el.getAttribute("id") ?? "";
    if (id === "challenge-form" || id === "cf-challenge-running") cloudflareInterstitial = true;
    if (el.tagName.toLowerCase() === "input") {
      const type = clean(el.getAttribute("type")).toLowerCase();
      if (type === "password") passwordFields++;
      const key = `${el.getAttribute("name") ?? ""} ${id}`;
      if (
        el.getAttribute("autocomplete") === "one-time-code" ||
        /(^|[^a-z])(otp|mfa|2fa)([^a-z]|$)|one[-_ ]?time|verification[-_ ]?code|(^|[^a-z])security[-_ ]?code([^a-z]|$)/i.test(
          key,
        )
      ) {
        oneTimeCode = true;
      }
    }
  }
  if (hcaptchaShown > 0 || (hcaptchaWidget && hcaptchaFrames === 0)) visibleCaptcha = true;
  const text = clean(d.body?.textContent);
  const signUpWords = /create (an |your )?account|sign up|register/i.test(text);
  return {
    forms,
    facts,
    signals: { visibleCaptcha, cloudflareInterstitial, passwordFields, oneTimeCode, signUpWords },
  };
}

// An embed has no reason to navigate another frame, a named window or a popup.
export function embeddedFormIsLocal(index: number, doc?: DomDocument): boolean {
  const d = doc ?? document;
  const form = d.forms[index];
  return (
    !!form &&
    !form.getAttribute?.("target") &&
    !Array.from(d.getElementsByTagName("base")).some((base) => base.hasAttribute("target"))
  );
}

// Read the complete question at fill and right before pressing Submit.
// Every checkbox description and its visible group legend must agree.
export function checkboxQuestion(
  arg: {
    index: number;
    name: string;
    options: readonly string[];
    selected?: readonly string[];
    pinned: boolean;
  },
  doc?: DomDocument,
): string | null {
  const form = (doc ?? document).forms[arg.index];
  if (!form) return null;
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  let count = 0;
  let question = "";
  for (const el of Array.from(form.elements)) {
    if (el.getAttribute("name") !== arg.name) continue;
    if (el.getAttribute("type")?.toLowerCase() !== "checkbox" || el.hasAttribute("disabled"))
      return null;
    const label = clean(el.labels?.[0]?.textContent || el.getAttribute("value") || "");
    if (
      arg.options[count] !== label ||
      (arg.selected && Boolean(el.checked) !== arg.selected.includes(label))
    )
      return null;
    if (arg.pinned) {
      const description = el.getAttribute("description")?.trim();
      if (!description || description.length > 1000 || (question && description !== question))
        return null;
      let group = el.parentElement;
      while (group && group.tagName !== "FIELDSET") group = group.parentElement;
      const legends = group?.getElementsByTagName?.("legend");
      const shown = clean(legends?.[0]?.textContent ?? "");
      if (
        legends?.length !== 1 ||
        (shown !== clean(description) && shown.replace(/\s*\*$/, "") !== clean(description))
      )
        return null;
      question = description;
    }
    count++;
  }
  return count === arg.options.length && count > 0 ? question : null;
}

// Runs in the page: in form `formIndex`, makes exactly the radios/checkboxes named `name` whose
// label is in `labels` checked (clicking, so the page's own handlers see it), and the rest
// unchecked. Returns how many of `labels` it found. `doc` is only for tests.
export function chooseOptions(
  arg: { formIndex: number; name: string; labels: string[] },
  doc?: DomDocument,
): number {
  const d = doc ?? document;
  const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
  const form = d.forms[arg.formIndex];
  if (!form) return 0;
  let found = 0;
  for (let i = 0; i < form.elements.length; i++) {
    const el = form.elements[i];
    if (!el || el.getAttribute("name") !== arg.name) continue;
    const label = el.labels && el.labels.length > 0 ? el.labels[0]?.textContent : null;
    const text = clean(label) || clean(el.getAttribute("value"));
    const want = arg.labels.includes(text);
    if (want) found++;
    if (Boolean(el.checked) !== want && el.click) el.click();
  }
  return found;
}

// Runs in the page (NS-316): in form `formIndex`, finds the one combobox this control names and the
// option list its `aria-controls` names, and counts the options whose text is exactly `label`.
// Exactly one is clicked (so react-select's own handler picks it); none or several click nothing.
// Returns -1 while the list isn't showing options yet, -2 when the one match isn't a plain
// element (it is, or sits inside, a button, link, label or other control), else the number of
// exact matches.
// A phone country shows just a flag and a shared calling code after selection.
// Return both from the one explicitly named option so the driver can verify them.
// A place box (Greenhouse's city lookup) lists places in its lookup service's own spelling
// ("Springfield, OH, USA"). With `spellings` (the approved place's other spellings, lower case,
// from `placeSpellings`: the same city, region and country, never a looser match), an option whose
// whole text is one of them counts when none is exactly the label; the first spelling any option
// has decides. The clicked option's own words are returned so the driver can read them back.
export function pickComboOption(
  arg: {
    formIndex: number;
    control: string;
    by: "name" | "id";
    label: string;
    phoneCountry?: boolean;
    spellings?: readonly string[];
  },
  doc?: DomDocument,
): number | { flag: string; dial: string } | { picked: string } {
  const d = doc ?? document;
  const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
  const form = d.forms[arg.formIndex];
  if (!form) return -1;
  const found: DomElement[] = [];
  for (let i = 0; i < form.elements.length; i++) {
    const el = form.elements[i];
    if (el && el.getAttribute(arg.by) === arg.control) found.push(el);
  }
  const input = found.length === 1 ? found[0] : undefined;
  if (input?.getAttribute("role") !== "combobox") return -1;
  const listId = input?.getAttribute("aria-controls");
  // The list's id must be one element's alone in the whole page, so a decoy list can't stand in.
  const everything = d.getElementsByTagName("*");
  let withId = 0;
  for (let i = 0; i < everything.length; i++) {
    if (listId && everything[i]?.getAttribute("id") === listId) withId++;
  }
  if (withId !== 1) return -1;
  const list = listId && d.getElementById ? d.getElementById(listId) : null;
  if (!list?.getElementsByTagName || list.getAttribute("role") !== "listbox") return -1;
  const all = list.getElementsByTagName("*");
  const options: DomElement[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el && el.getAttribute("role") === "option") options.push(el);
  }
  if (options.length === 0) return -1;
  let exact = options.filter((o) => {
    const label = clean(o.textContent);
    return (
      label === arg.label || (arg.phoneCountry && label.replace(/ \+\d{1,4}$/, "") === arg.label)
    );
  });
  if (exact.length === 0) {
    for (const spelling of arg.spellings ?? []) {
      const same = options.filter((o) => clean(o.textContent).toLowerCase() === spelling);
      if (same.length === 0) continue;
      exact = same;
      break;
    }
  }
  // The click must only pick an option: a page may make the "option" a submit button, a link, or
  // put it inside one (or a label), and a click there would submit or navigate before every check
  // the driver makes before its one submit. Only a plain element outside any control is clicked.
  const plain = ["div", "li", "span"];
  const active = ["button", "a", "label", "summary", "input", "select", "textarea", "option"];
  const inert = (o: DomElement): boolean => {
    if (!plain.includes(o.tagName.toLowerCase()) || o.hasAttribute("form")) return false;
    let up = o.parentElement ?? null;
    while (up) {
      if (active.includes(up.tagName.toLowerCase())) return false;
      up = up.parentElement ?? null;
    }
    return true;
  };
  if (exact.length === 1) {
    const only = exact[0];
    if (!only || !inert(only)) return -2;
    if (arg.phoneCountry) {
      const dial = / (\+\d{1,4})$/.exec(clean(only.textContent))?.[1];
      const flags = Array.from(only.getElementsByTagName?.("*") ?? [])
        .map((el) => /(?:^| )iti__([a-z]{2})(?: |$)/.exec(clean(el.getAttribute("class")))?.[1])
        .filter(Boolean);
      const flag = flags[0];
      if (!dial || flags.length !== 1 || !flag) return -2;
      only.click?.();
      return { flag, dial };
    }
    if (arg.spellings) {
      const picked = clean(only.textContent);
      only.click?.();
      return { picked };
    }
    only.click?.();
  }
  return exact.length;
}

// Runs in the page (NS-316): whether the combobox this control names now shows exactly `label`. The
// shown value is the text of the nearest ancestor (up to 5 up) with a class ending in "control",
// react-select's own control box. No such box, or other text, is false.
export function comboShows(
  arg: {
    formIndex: number;
    control: string;
    by: "name" | "id";
    label: string;
    country?: { flag: string; dial: string };
    phone?: string;
  },
  doc?: DomDocument,
): boolean {
  const d = doc ?? document;
  const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
  const form = d.forms[arg.formIndex];
  if (!form) return false;
  const found: DomElement[] = [];
  for (let i = 0; i < form.elements.length; i++) {
    const el = form.elements[i];
    if (el && el.getAttribute(arg.by) === arg.control) found.push(el);
  }
  if (found.length !== 1) return false;
  let node = found[0]?.parentElement ?? null;
  for (let up = 0; node && up < 5; up++) {
    const classes = clean(node.getAttribute("class")).split(" ");
    if (classes.some((c) => /control$/i.test(c))) {
      if (!arg.country) return clean(node.textContent) === arg.label;
      const { flag, dial } = arg.country;
      const shown = Array.from(node.getElementsByTagName?.("*") ?? []).filter((el) =>
        /(?:^| )select__single-value(?: |$)/.test(clean(el.getAttribute("class"))),
      );
      const value = shown[0];
      if (shown.length !== 1 || !value || clean(value.textContent) !== dial) return false;
      const flags = Array.from(value.getElementsByTagName?.("*") ?? []).filter((el) =>
        clean(el.getAttribute("class")).split(" ").includes("iti__flag"),
      );
      if (
        flags.length !== 1 ||
        !flags[0]?.getAttribute("class")?.split(/\s+/).includes(`iti__${flag}`)
      )
        return false;
      if (!arg.phone) return true;
      // Formatting may drop the dial code for a national number. A reset
      // or an unrelated number after changing country must stop the press.
      const phones = Array.from(form.elements).filter((el) => el.getAttribute("id") === "phone");
      const digits = phones[0]?.value?.replace(/\D/g, "");
      const expected = arg.phone.replace(/\D/g, "");
      if (phones.length !== 1 || !digits) return false;
      return (
        digits === expected || (arg.phone.startsWith("+") && dial.slice(1) + digits === expected)
      );
    }
    node = node.parentElement ?? null;
  }
  return false;
}

// Limits on what a page may report. Real application forms are far smaller; a page past them is
// refused instead of filling the worker's memory.
export const COLLECT_LIMITS = { forms: 50, controls: 500, options: 200, chars: 1000 } as const;

class CollectedError extends Error {
  override name = "DriverError";
}

// `collectPage` runs beside the page's own script, which can redefine the DOM members it reads,
// so its answer is checked here in Node: the exact shape, strings and booleans only, and the
// limits above. Anything else throws (a `driver_error` handoff in the gateway).
export function checkCollected(value: unknown): CollectedPage {
  const fail = (what: string): never => {
    throw new CollectedError(`the page reported ${what}`);
  };
  const str = (v: unknown): string =>
    typeof v === "string" && v.length <= COLLECT_LIMITS.chars ? v : fail("a bad string");
  const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : fail("a bad flag"));
  const list = (v: unknown, max: number): unknown[] =>
    Array.isArray(v) && v.length <= max ? v : fail("a bad list");
  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === "object" && v !== null ? (v as Record<string, unknown>) : fail("a bad object");
  const page = obj(value);
  const signals = obj(page.signals);
  const passwordFields = signals.passwordFields;
  if (
    typeof passwordFields !== "number" ||
    !Number.isInteger(passwordFields) ||
    passwordFields < 0
  ) {
    fail("a bad count");
  }
  let controls = 0;
  const forms = list(page.forms, COLLECT_LIMITS.forms).map((form) =>
    list(form, COLLECT_LIMITS.controls).map((raw): RawControl => {
      controls++;
      if (controls > COLLECT_LIMITS.controls) fail("too many controls");
      const c = obj(raw);
      const by = c.by === "name" || c.by === "id" ? c.by : fail("a bad key kind");
      return {
        tag: str(c.tag),
        type: str(c.type),
        name: str(c.name),
        by,
        required: bool(c.required),
        options: list(c.options, COLLECT_LIMITS.options).map(str),
      };
    }),
  );
  const count = (v: unknown): number =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= COLLECT_LIMITS.controls
      ? v
      : fail("a bad count");
  let submitTotal = 0;
  const facts = list(page.facts, COLLECT_LIMITS.forms).map((raw): FormFacts => {
    const f = obj(raw);
    return {
      unnamedFields: count(f.unnamedFields),
      comboboxes: count(f.comboboxes),
      ambiguousIds: count(f.ambiguousIds),
      getMethod: bool(f.getMethod),
      submitOverrides: count(f.submitOverrides),
      leverSubmits: f.leverSubmits === undefined ? 0 : count(f.leverSubmits),
      submits: list(f.submits, COLLECT_LIMITS.controls).map((s) => {
        // A total across every form, as for controls.
        submitTotal++;
        if (submitTotal > COLLECT_LIMITS.controls) fail("too many submit buttons");
        const b = obj(s);
        return { hidden: bool(b.hidden), captcha: bool(b.captcha) };
      }),
    };
  });
  // One set of facts per form, or the answer isn't the reader's own.
  if (facts.length !== forms.length) fail("facts that don't match its forms");
  return {
    forms,
    facts,
    signals: {
      visibleCaptcha: bool(signals.visibleCaptcha),
      cloudflareInterstitial: bool(signals.cloudflareInterstitial),
      passwordFields: passwordFields as number,
      oneTimeCode: bool(signals.oneTimeCode),
      signUpWords: bool(signals.signUpWords),
    },
  };
}

// Input types that read as plain text to the adapters.
const TEXT_TYPES = new Set(["text", "url", "number", "date", "search", "month", "week", "time"]);
const KEPT_TYPES = new Set(["email", "tel", "file", "hidden"]);

// Controls → the gateway's FormFields: a radio or checkbox group is one field with every label as
// an option; buttons, passwords and anything else unknown are left out.
export function toFields(controls: readonly RawControl[]): FormField[] {
  const fields: FormField[] = [];
  const groups = new Map<string, FormField & { options: string[] }>();
  for (const c of controls) {
    // Found by id (NS-316): marked, so the driver looks it up by id and nothing else.
    const by = c.by === "id" ? { by: "id" as const } : {};
    if (c.type === "combobox" && c.tag === "input") {
      fields.push({ name: c.name, type: "combobox", required: c.required, ...by });
    } else if (c.tag === "select") {
      fields.push({
        name: c.name,
        type: "select",
        required: c.required,
        options: [...c.options],
        ...by,
      });
    } else if (c.tag === "textarea") {
      fields.push({ name: c.name, type: "textarea", required: c.required, ...by });
    } else if (c.tag === "input" && (c.type === "radio" || c.type === "checkbox")) {
      const group = groups.get(c.name);
      if (group && group.type === c.type) {
        group.options.push(...c.options);
        group.required = group.required || c.required;
      } else if (!group) {
        const field = {
          name: c.name,
          type: c.type as "radio" | "checkbox",
          required: c.required,
          options: [...c.options],
        };
        groups.set(c.name, field);
        fields.push(field);
      }
    } else if (c.tag === "input" && TEXT_TYPES.has(c.type)) {
      fields.push({ name: c.name, type: "text", required: c.required, ...by });
    } else if (c.tag === "input" && KEPT_TYPES.has(c.type)) {
      fields.push({ name: c.name, type: c.type as FormField["type"], required: c.required, ...by });
    }
  }
  return fields;
}

// Something only Paul's hands may get past (ADR-0003), or null. Never solved, never worked around.
export function challengeOf(s: ChallengeSignals): Challenge | null {
  if (s.visibleCaptcha || s.cloudflareInterstitial) return "captcha";
  if (s.oneTimeCode) return "mfa";
  if (s.passwordFields >= 2 || (s.passwordFields === 1 && s.signUpWords)) return "account";
  if (s.passwordFields === 1) return "login";
  return null;
}

// Why the driver must not fill or submit a form, or null (NS-255). Refuse, never handle: each of
// these is a form shape the recorded Greenhouse or Lever pages showed, which the driver would
// fill wrongly (a field it can't name, a dropdown that isn't a select) or submit through the wrong
// button (a hidden one, one a CAPTCHA script presses, or a type="button" it doesn't press).
export const FORM_PROBLEMS = [
  "unnamed_fields",
  "combobox",
  "ambiguous_ids",
  "submit_overrides",
  "no_submit",
  "several_submits",
  "hidden_submit",
  "captcha_submit",
] as const;
export type FormProblem = (typeof FORM_PROBLEMS)[number];

export function formProblem(f: FormFacts): FormProblem | null {
  if (f.unnamedFields > 0) return "unnamed_fields";
  if (f.comboboxes > 0) return "combobox";
  if (f.ambiguousIds > 0) return "ambiguous_ids";
  if (f.submitOverrides > 0) return "submit_overrides";
  if (f.submits.some((s) => s.captcha)) return "captcha_submit";
  if (f.submits.some((s) => s.hidden)) return "hidden_submit";
  if (f.submits.length === 0) return "no_submit";
  if (f.submits.length > 1) return "several_submits";
  return null;
}

// The form to fill: the one with the most fields (an ATS page may also carry a search or
// newsletter form). Null when the page has none.
export function pickForm(
  forms: readonly RawControl[][],
): { index: number; fields: FormField[] } | null {
  let best: { index: number; fields: FormField[] } | null = null;
  for (const [index, controls] of forms.entries()) {
    const fields = toFields(controls);
    if (fields.length > 0 && (best === null || fields.length > best.fields.length)) {
      best = { index, fields };
    }
  }
  return best;
}
