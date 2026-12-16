import { type CollectedPage, checkCollected, collectPage } from "../browser/collect.js";
import {
  checkOracleView,
  collectOracleView,
  ORACLE_PHONE_LOCATOR,
  ORACLE_PIN_LENGTH,
  type OracleField,
} from "../browser/oracle-collect.js";
import {
  type OracleCombo,
  oracleChooseRow,
  oracleComboOf,
  oracleRowsShown,
} from "../browser/oracle-pick.js";
import type { OracleAction } from "../browser/oracle-plan.js";
import type { OracleSignInSite } from "./oracle-run.js";
import type { OracleSectionSite } from "./oracle-sections.js";
import type { SiteStep } from "./run.js";
import type { HeldSecret } from "./verification.js";

// Oracle Recruiting Cloud's side of the sign-in steps (NS-391 slice 3b): the engine's
// `OracleSignInSite` on one browser page on the tenant's own host. It acts only on a view
// `checkOracleView` recognized, through the recording's own markers, each exactly one match by
// the browser's own count, reads every typed value back and reads the view again right before it
// presses (NS-256). It never fills the honeypot, never presses the notice's own "Agree" (the box is
// ticked by the engine's choice, after the notice is kept), and never types anything but a code
// of exactly the boxes' count of digits. The recording found the mouse can land on the cookie
// banner, so Next and Verify are pressed with Enter (`specs/NS-391/recorded-oracle.md`).

// The members of Playwright's Locator and Page this uses; a real Page satisfies them.
export interface OracleLocator {
  count(): Promise<number>;
  nth(index: number): OracleLocator;
  fill(value: string): Promise<void>;
  inputValue(): Promise<string>;
  click(): Promise<void>;
  // Focuses the element and presses one key: Next and Verify take Enter.
  press(key: string): Promise<void>;
  isChecked(): Promise<boolean>;
  // Whether the element is shown (laid out and not hidden by style).
  isVisible(): Promise<boolean>;
  getAttribute(name: string): Promise<string | null>;
  // The words a person sees, never hidden text.
  innerText(): Promise<string>;
  evaluate<R>(fn: (root: unknown) => R): Promise<R>;
}
export interface OraclePage {
  url(): string;
  locator(selector: string): OracleLocator;
  // A short pause while a view renders after a press.
  waitForTimeout(ms: number): Promise<void>;
  // Runs a self-contained in-page function with one serializable argument (Playwright's own
  // `page.evaluate(fn, arg)`): the combobox reader and picker (slice 4c), run from their source.
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
}

export type OracleSiteOptions = {
  page: OraclePage;
  postingUrl?: string;
  // The tenant's own host (`acme.fa.us2.oraclecloud.com`): the page must stay on it.
  host: string;
};

// How long a view may take to show after a press: VIEW_TRIES reads, VIEW_WAIT_MS apart (about
// 15 s: Oracle sends the email and loads the next view in between).
const VIEW_TRIES = 30;
const VIEW_WAIT_MS = 500;
// A notice longer than this isn't one the recording shows (about 1,350 characters).
const MAX_NOTICE_CHARS = 20_000;

const S = {
  email: 'form input[name="primary-email"][type="email"]',
  honeypot: 'input[name="honey-pot"]',
  terms: 'form input#legal-disclaimer-checkbox[type="checkbox"]',
  termsToggle: 'form label[for="legal-disclaimer-checkbox"] .apply-flow-input-checkbox__button',
  termsLink: "form a#legal-disclaimer-link",
  noticeDialog: "oj-dialog.standard-apply-flow-agreement__dialog",
  notice: "oj-dialog.standard-apply-flow-agreement__dialog .app-dialog__content",
  noticeClose: "oj-dialog.standard-apply-flow-agreement__dialog button.app-dialog__close",
  next: 'form button[type="submit"].apply-flow-pagination__button[aria-label="Next"]',
  pins: "form.pin-code-verification input.pin-code-input__input",
  verify: 'form.pin-code-verification button[type="submit"]',
  // A section's own Next (slice 3c); its Submit is never pressed here.
  sectionNext: 'form.apply-flow__content-form button[data-qa="applyFlowPaginationNextButton"]',
  // The last section's Submit (slice 3d), pressed once under the gateway's claim.
  sectionSubmit: "form.apply-flow__content-form button.apply-flow-pagination__submit-button",
} as const;

// A section's form, and the one phone box with no name (in the contact block, as `tel`).
const CONTENT = "form.apply-flow__content-form";
const PHONE = `${CONTENT} .apply-flow-block--personal-information-basic input[type="tel"]:not([name])`;
// A name or id goes into a selector only when it is plain: anything else is never acted on.
const PLAIN = /^[A-Za-z0-9_-]{1,100}$/;

type Failed = Exclude<SiteStep<never>, { ok: true }>;
const UNKNOWN: Failed = { ok: false, unknown: true };

type View = Awaited<ReturnType<OracleSignInSite["view"]>>;

// The in-page readers, passed as they are so Playwright runs each from its own source; the
// element Playwright hands them is unused (each reads the whole document).
const readView = collectOracleView as unknown as (root: unknown) => unknown;
const readSignals = collectPage as unknown as (root: unknown) => CollectedPage;
// The combobox reader and picker run in the page from their own source, given their argument
// alone (the document is the page's own).
const readCombo = oracleComboOf as (arg: { locator: string }) => OracleCombo;
const pickRow = oracleChooseRow as (arg: { locator: string; value: string }) => number;
const countShown = oracleRowsShown as (arg: { locator: string }) => number;
// Presses an element in the page itself (its own `click()`), so a banner drawn over it can't take
// the press: Oracle's Knockout bindings answer the click event either way. Used only on targets
// already found as exactly one match.
const tapInPage = (el: unknown): void => {
  (el as { click?: () => void }).click?.();
};

// How long a combobox's list may take to show its rows after the value is typed, and its value to
// settle after the row is clicked: PICK_TRIES reads, PICK_WAIT_MS apart (about 5 s).
const PICK_TRIES = 20;
const PICK_WAIT_MS = 250;

// Whether what a box shows is what was typed. Exact for every box but the phone: Oracle's phone
// box reformats what is typed ("555 0100" as "(555) 0100"), so it holds when the digits, in
// order, are the typed ones' and it shows nothing but digits, spaces and + ( ) - . (agent 7's
// e2e finding, slice 4c). Anything else, a letter or another digit, still fails.
export function shownHolds(locator: string, typed: string, shown: string): boolean {
  if (locator !== ORACLE_PHONE_LOCATOR) return shown === typed;
  if (!/^[0-9 +().-]*$/.test(shown)) return false;
  const digits = (s: string) => s.replace(/[^0-9]/g, "");
  return digits(typed) !== "" && digits(shown) === digits(typed);
}

export function createOracleSite(options: OracleSiteOptions): OracleSignInSite & OracleSectionSite {
  const { page, host } = options;
  // The notice `readTerms` handed the engine: the box is ticked only after it was read.
  let termsRead = false;

  const posting =
    options.postingUrl &&
    new URL(options.postingUrl).pathname.replace(/\/$/, "").replace(/\/apply(?:\/email)?$/, "");
  const onHost = (): boolean => {
    try {
      const url = new URL(page.url());
      if (
        posting &&
        /\/job\/[a-zA-Z0-9_-]+$/.test(posting) &&
        url.pathname.replace(/\/$/, "") !== posting &&
        !url.pathname.startsWith(`${posting}/apply/`) &&
        url.pathname !== `${posting}/apply`
      )
        return false;
      return url.protocol === "https:" && url.host === host && !url.username && !url.password;
    } catch {
      return false;
    }
  };

  // Exactly one element by the browser's own count, or null; off the host, nothing. Every type,
  // tick and press goes through this, so the host is asked again right before each one.
  const only = async (selector: string): Promise<OracleLocator | null> => {
    if (!onHost()) return null;
    const found = page.locator(selector);
    return (await found.count()) === 1 ? found : null;
  };

  const view = async (): Promise<View> => {
    if (!onHost()) return UNKNOWN;
    const root = page.locator(":root");
    // A CAPTCHA, an interstitial or a password field is Paul's (ADR-0003). The code step's own
    // one-time-code boxes aren't a challenge here: they are the step itself.
    const signals = checkCollected(await root.evaluate(readSignals)).signals;
    if (signals.visibleCaptcha || signals.cloudflareInterstitial) {
      return { ok: false, challenge: "captcha" };
    }
    if (signals.passwordFields > 0) return { ok: false, challenge: "login" };
    if (!onHost()) return UNKNOWN;
    const check = checkOracleView(await root.evaluate(readView), page.url());
    if (!check.ok) return UNKNOWN;
    return { ok: true, view: check.view };
  };

  // Waits for the page to show `want` after a press: a challenge comes back as one, any other
  // view after the wait as unknown.
  const awaitView = async (want: "email" | "code" | "section"): Promise<Failed | null> => {
    for (let i = 0; i < VIEW_TRIES; i++) {
      await page.waitForTimeout(VIEW_WAIT_MS);
      // A read the page's own navigation cut short ("execution context was destroyed") is "not
      // yet": after Verify the code is spent, so a throw here would lose a good sign-in.
      const now = await view().catch((): View => UNKNOWN);
      if (now.ok && now.view === want) return null;
      if (!now.ok && "challenge" in now) return now;
    }
    return UNKNOWN;
  };

  // The honeypot holds nothing: Northstar never types there, and a page that filled it itself
  // isn't one to send.
  const honeypotEmpty = async (): Promise<boolean> => {
    const pots = page.locator(S.honeypot);
    const n = await pots.count();
    for (let i = 0; i < n; i++) if ((await pots.nth(i).inputValue()) !== "") return false;
    return true;
  };

  // Which blocks and fields a section has, so a press that left the page on the same one is seen.
  const shape = (blocks: readonly string[], fields: readonly OracleField[]): string =>
    `${blocks.join(",")}#${fields.map((f) => `${f.block}/${f.locator}`).join("|")}`;

  type Section =
    | { ok: true; last: boolean; fields: OracleField[]; savedItems: number; shape: string }
    | Exclude<View, { ok: true }>;
  // The section `section()` last handed out: `fill` acts only on that one.
  let planned: string | null = null;

  // The section the page shows now, as `checkOracleView` checked it; any other view is unknown.
  const readSection = async (): Promise<Section> => {
    const now = await view();
    if (!now.ok) return now;
    if (now.view !== "section") return UNKNOWN;
    const check = checkOracleView(await page.locator(":root").evaluate(readView), page.url());
    if (!check.ok || check.view !== "section") return UNKNOWN;
    return {
      ok: true,
      last: check.last,
      fields: check.fields,
      savedItems: check.savedItems,
      shape: shape(check.blocks, check.fields),
    };
  };

  // A text box by its recorded name, or the one nameless phone box.
  const textBox = async (locator: string): Promise<OracleLocator | null> => {
    if (locator === ORACLE_PHONE_LOCATOR) return only(PHONE);
    return PLAIN.test(locator) ? only(`${CONTENT} input[name="${locator}"]`) : null;
  };

  const type = async (locator: string, value: string): Promise<boolean> => {
    const box = await textBox(locator);
    if (!box) return false;
    await box.fill(value);
    return shownHolds(locator, value, await box.inputValue());
  };

  // A `cx-select` combobox by its recorded name (slice 4c), or null: one match by the browser's
  // count, and the page's own reader must agree it is one input with one list.
  const comboBox = async (locator: string): Promise<OracleLocator | null> =>
    PLAIN.test(locator)
      ? only(`${CONTENT} input[role="combobox"].cx-select-input[name="${locator}"]`)
      : null;
  const comboValue = async (locator: string): Promise<string | null> => {
    if (!onHost()) return null;
    const combo = await page.evaluate(readCombo, { locator });
    return combo.inputs === 1 ? combo.value : null;
  };

  // Chooses `value` in a combobox: one already showing it is left as it is; otherwise all but the
  // value's last character is typed to filter the list, the one shown row whose words are exactly
  // the value is clicked (`oracleChooseRow`: never containment, never a row holding a control), and
  // the box must then show the whole value. Typing less than the value is what makes that read-back
  // prove the click took: typed text alone never shows it. The one exception: a list that answers
  // only a whole value (the recording's ZIP list answered the typed code) shows no exact row for
  // the shorter text, so the whole value is typed once more and an exact row must still be found
  // and clicked, but the read-back can't tell a click that didn't take; there the site's own check
  // before Next is what refuses a box nobody picked in. A list that shows no row at all is opened once with the box's own toggle
  // button (the recording opened each that way). No row, two rows or a box that never shows the
  // value is false. Never presses Escape (the recording: it can clear what was typed).
  const choose = async (locator: string, value: string): Promise<boolean> => {
    const box = await comboBox(locator);
    if (!box) return false;
    if ((await comboValue(locator)) === value) return true;
    const shorter = value.length > 1 ? value.slice(0, -1) : value;
    let picked = false;
    // The toggle is pressed at most once a pick: a second press could close what the first opened.
    const toggle = { pressed: false };
    for (const typed of shorter === value ? [value] : [shorter, value]) {
      await box.fill(typed);
      const found = await pickAfterTyping(box, locator, value, toggle);
      if (found === "refused") return false;
      if (found === "picked") {
        picked = true;
        break;
      }
    }
    if (!picked) return false;
    for (let i = 0; i < PICK_TRIES; i++) {
      if ((await comboValue(locator)) === value) return true;
      await page.waitForTimeout(PICK_WAIT_MS);
    }
    return false;
  };

  // Waits for the list to show the one exact row and clicks it: `picked`, `none` when it never
  // showed one, `refused` for two rows or one holding a control (never guessed between).
  const pickAfterTyping = async (
    box: OracleLocator,
    locator: string,
    value: string,
    toggle: { pressed: boolean },
  ): Promise<"picked" | "none" | "refused"> => {
    for (let i = 0; i < PICK_TRIES; i++) {
      await page.waitForTimeout(PICK_WAIT_MS);
      if (!onHost()) return "refused";
      const matched = await page.evaluate(pickRow, { locator, value });
      if (matched === -1 || matched > 1) return "refused";
      if (matched === 1) return "picked";
      // Halfway with no row shown at all: open the list with the box's own toggle button, once.
      if (!toggle.pressed && i === PICK_TRIES / 2 && !(await rowsShown(locator))) {
        toggle.pressed = true;
        if (!(await openList(box))) return "none";
      }
    }
    return "none";
  };

  // Whether the box's list shows any row now.
  const rowsShown = async (locator: string): Promise<boolean> =>
    onHost() && (await page.evaluate(countShown, { locator })) > 0;

  // Presses the box's own toggle button (`<id>-toggle-button`, one match), in the page: a click
  // there can't land on the cookie banner. False when the box has no plain id or no one toggle.
  const openList = async (box: OracleLocator): Promise<boolean> => {
    const id = await box.getAttribute("id");
    if (id === null || !PLAIN.test(id)) return false;
    // A plain button only (a button with no type submits the form), shown, as the recording's is.
    const toggle = await only(`${CONTENT} button[type="button"][id="${id}-toggle-button"]`);
    if (!toggle || !(await toggle.isVisible()) || !onHost()) return false;
    await toggle.evaluate(tapInPage);
    return true;
  };

  // A Yes/No question's radios, each with the one shown label whose words name it.
  const radios = async (
    locator: string,
  ): Promise<{ radio: OracleLocator; label: OracleLocator; words: string }[] | null> => {
    if (!PLAIN.test(locator) || !onHost()) return null;
    const all = page.locator(`${CONTENT} input[type="radio"][name="${locator}"]`);
    const n = await all.count();
    if (n !== 2) return null;
    const found = [];
    for (let i = 0; i < n; i++) {
      const radio = all.nth(i);
      const id = await radio.getAttribute("id");
      if (id === null || !PLAIN.test(id)) return null;
      // The label's press reaches the first element with that id in the whole page, so the id
      // must be this radio's alone.
      if ((await page.locator(`[id="${id}"]`).count()) !== 1) return null;
      const label = await only(`${CONTENT} label[for="${id}"]`);
      if (!label || !(await label.isVisible())) return null;
      // biome-ignore lint/performance/useDomNodeTextContent: the words a person sees pick the answer (NS-395).
      found.push({ radio, label, words: (await label.innerText()).trim() });
    }
    return found;
  };

  // Clicks the label whose words are exactly the option, then checks only its radio is chosen.
  const answer = async (action: Extract<OracleAction, { kind: "answer" }>): Promise<boolean> => {
    const found = await radios(action.locator);
    const pick = found?.filter((r) => r.words === action.option) ?? [];
    if (pick.length !== 1 || !pick[0]) return false;
    if (!(await pick[0].radio.isChecked())) {
      if (!onHost()) return false;
      // Pressed in the page, not by the pointer: section 3's twenty questions run down past the
      // cookie banner, which the recording found can cover a pointer's press (Next and Verify too).
      await pick[0].label.evaluate(tapInPage);
    }
    return answered(action);
  };

  const answered = async (action: Extract<OracleAction, { kind: "answer" }>): Promise<boolean> => {
    const found = await radios(action.locator);
    if (!found) return false;
    for (const r of found) {
      if ((await r.radio.isChecked()) !== (r.words === action.option)) return false;
    }
    return true;
  };

  // Whether every planned value is on the page as planned.
  const holds = async (actions: readonly OracleAction[]): Promise<boolean> => {
    for (const action of actions) {
      if (action.kind === "answer") {
        if (!(await answered(action))) return false;
        continue;
      }
      if (action.kind === "choose") {
        if ((await comboValue(action.locator)) !== action.value) return false;
        continue;
      }
      const box = await textBox(action.locator);
      if (!box || !shownHolds(action.locator, action.value, await box.inputValue())) return false;
    }
    return true;
  };

  // Candidate Experience loads its posting asynchronously. Open only the approved
  // job's own Apply Now action, once, after the registry check. A direct email
  // page needs no press. Never treat a different job on the same host as ours.
  // Candidate Experience can render the same action above and below the description.
  // Only collapse Oracle's matching, standalone pair. Never pick among different actions.
  const applyAction = async (): Promise<OracleLocator | null> => {
    const selector = "button.apply-now-button:visible:enabled";
    const buttons = page.locator(selector);
    const count = await buttons.count();
    if (count === 1) return only(selector);
    if (count !== 2) return null;
    const mirrored = page.locator(
      ".job-details__section-apply-button > button.apply-now-button--apply-now.apply-now-button:visible:enabled:not([form],[formaction],[formmethod],[aria-disabled=true],form *)",
    );
    if ((await mirrored.count()) !== 2) return null;
    for (const index of [0, 1]) {
      const action = mirrored.nth(index);
      const binding = await action.getAttribute("data-bind");
      // biome-ignore lint/performance/useDomNodeTextContent: require visible text on both controls.
      const label = (await action.innerText()).trim();
      if (
        binding?.replace(/\s/g, "") !== "click:click,enable:isEnable,class:buttonStatusClass" ||
        !/^apply now$/i.test(label)
      )
        return null;
    }
    return mirrored.nth(0);
  };
  let opened = false;
  let submittedFrom: string | null = null;
  const receiptWords =
    /^(?:thank you for applying|your application (?:has been|was) (?:successfully )?(?:submitted|received)|we (?:have )?received your application)[.!]?$/i;
  return {
    async view() {
      if (!posting || opened || !/\/job\/[a-zA-Z0-9_-]+$/.test(posting)) return view();
      for (let i = 0; i < VIEW_TRIES; i++) {
        if (i) await page.waitForTimeout(VIEW_WAIT_MS);
        if (!onHost()) return UNKNOWN;
        const path = new URL(page.url()).pathname.replace(/\/$/, "");
        if (![posting, `${posting}/apply`, `${posting}/apply/email`].includes(path)) return UNKNOWN;
        const now = await view().catch((): View => UNKNOWN);
        if (now.ok || "challenge" in now) return now;
        if (opened || path !== posting) continue;
        const button = await applyAction();
        if (!button || (await button.getAttribute("aria-disabled")) === "true") continue;
        // biome-ignore lint/performance/useDomNodeTextContent: match the visible action only.
        if (!/^apply now$/i.test((await button.innerText()).trim())) return UNKNOWN;
        if (!onHost() || new URL(page.url()).pathname.replace(/\/$/, "") !== posting)
          return UNKNOWN;
        opened = true;
        await button.press("Enter");
      }
      return UNKNOWN;
    },

    async readTerms() {
      const now = await view();
      if (!now.ok) return now;
      if (now.view !== "email") return UNKNOWN;
      const link = await only(S.termsLink);
      const box = await only(S.terms);
      if (!link || !box) return UNKNOWN;
      // The recorded link opens the dialog in the page: `href="#"` and no target. Anything else
      // could open another page, which is never done. The box must be unticked before and after:
      // a click that ticks it (a link that isn't one, inside the box's label) ticks it before the
      // notice is kept.
      if (
        (await link.getAttribute("href")) !== "#" ||
        (await link.getAttribute("target")) !== null
      ) {
        return UNKNOWN;
      }
      if (await box.isChecked()) return UNKNOWN;
      await link.click();
      const boxAfter = await only(S.terms);
      if (!boxAfter || (await boxAfter.isChecked())) return UNKNOWN;
      // The notice as a person reads it: only while its dialog and content are shown, cut in the
      // page past the limit (a huge notice never crosses into Node whole), and the same on two
      // reads in a row, so a "Loading…" or a text still changing is never what Paul agrees to.
      let text = "";
      let last: string | null = null;
      for (let i = 0; i < VIEW_TRIES; i++) {
        await page.waitForTimeout(VIEW_WAIT_MS);
        const dialog = await only(S.noticeDialog);
        const shown = await only(S.notice);
        if (!dialog || !shown || !(await dialog.isVisible()) || !(await shown.isVisible())) {
          last = null;
          continue;
        }
        const now = (
          await shown.evaluate((e) =>
            // biome-ignore lint/performance/useDomNodeTextContent: the words a person reads are what Paul agrees to (NS-395).
            String((e as { innerText?: unknown }).innerText ?? "").slice(0, 20_001),
          )
        ).trim();
        if (now !== "" && now === last) {
          text = now;
          break;
        }
        last = now;
      }
      if (text === "" || text.length > MAX_NOTICE_CHARS) return UNKNOWN;
      // Closed, never "Agree": the engine ticks the box itself, after the notice is kept.
      const close = await only(S.noticeClose);
      if (!close) return UNKNOWN;
      await close.click();
      const back = await awaitView("email");
      if (back) return back;
      termsRead = true;
      return { ok: true, value: { text, url: page.url() } };
    },

    async submitEmail({ email, tickTerms }) {
      // The terms box is required: the email goes only with it ticked, after its notice was read.
      if (!tickTerms || !termsRead) return UNKNOWN;
      const now = await view();
      if (!now.ok) return now;
      if (now.view !== "email") return UNKNOWN;
      const field = await only(S.email);
      if (!field) return UNKNOWN;
      await field.fill(email);
      if ((await field.inputValue()) !== email) return UNKNOWN;
      const box = await only(S.terms);
      if (!box) return UNKNOWN;
      if (!(await box.isChecked())) {
        const toggle = await only(S.termsToggle);
        if (!toggle) return UNKNOWN;
        await toggle.click();
      }
      if (!(await box.isChecked())) return UNKNOWN;
      // Read again right before the press (NS-256): still the email view, the address still
      // there, the box still ticked and the honeypot still empty.
      const again = await view();
      if (!again.ok) return again;
      if (again.view !== "email") return UNKNOWN;
      const fieldNow = await only(S.email);
      const boxNow = await only(S.terms);
      if (!fieldNow || !boxNow || (await fieldNow.inputValue()) !== email) return UNKNOWN;
      if (!(await boxNow.isChecked()) || !(await honeypotEmpty())) return UNKNOWN;
      const next = await only(S.next);
      if (!next) return UNKNOWN;
      await next.press("Enter");
      const after = await awaitView("code");
      return after ?? { ok: true, value: "sent" };
    },

    async enterCode(secret: HeldSecret) {
      const now = await view();
      if (!now.ok) return now;
      if (now.view !== "code") return UNKNOWN;
      const digits = secret.reveal();
      // Exactly one digit per box: anything else is never typed.
      if (!new RegExp(`^[0-9]{${ORACLE_PIN_LENGTH}}$`).test(digits)) return UNKNOWN;
      const boxes = page.locator(S.pins);
      if (!onHost() || (await boxes.count()) !== ORACLE_PIN_LENGTH) return UNKNOWN;
      for (let i = 0; i < ORACLE_PIN_LENGTH; i++) {
        if (!onHost()) return UNKNOWN;
        await boxes.nth(i).fill(digits[i] as string);
      }
      for (let i = 0; i < ORACLE_PIN_LENGTH; i++) {
        if ((await boxes.nth(i).inputValue()) !== digits[i]) return UNKNOWN;
      }
      const again = await view();
      if (!again.ok) return again;
      if (again.view !== "code") return UNKNOWN;
      if (!(await honeypotEmpty())) return UNKNOWN;
      const verify = await only(S.verify);
      if (!verify) return UNKNOWN;
      await verify.press("Enter");
      const after = await awaitView("section");
      return after ?? { ok: true, value: "signed_in" };
    },

    async section() {
      const now = await readSection();
      if (!now.ok) return now;
      planned = now.shape;
      return {
        ok: true,
        value: { last: now.last, fields: now.fields, savedItems: now.savedItems },
      };
    },

    async fill(actions) {
      const now = await readSection();
      if (!now.ok) return now;
      // A script swapped the section since it was planned: its boxes may share names, never typed.
      if (planned === null || now.shape !== planned) return UNKNOWN;
      for (const action of actions) {
        const done =
          action.kind === "type"
            ? await type(action.locator, action.value)
            : action.kind === "choose"
              ? await choose(action.locator, action.value)
              : await answer(action);
        if (!done) return UNKNOWN;
      }
      // Read every value back once all are typed: a later box's script can clear an earlier one.
      return (await holds(actions)) ? { ok: true, value: "filled" } : UNKNOWN;
    },

    async receipt() {
      if (!submittedFrom || !posting || !onHost()) return null;
      const at = page.url();
      const path = new URL(at).pathname.replace(/\/$/, "");
      if (
        path === submittedFrom ||
        !["confirmation", "thank-you", "thankyou", "success"].some(
          (end) => path === `${posting}/apply/${end}`,
        )
      )
        return null;
      if (
        await page
          .locator(
            "form.apply-flow__content-form,input[type=password],input[autocomplete=one-time-code],iframe",
          )
          .count()
      )
        return null;
      const heading = await only("h1:visible");
      if (!heading) return null;
      // biome-ignore lint/performance/useDomNodeTextContent: only visible confirmation words count.
      const words = (await heading.innerText()).trim();
      return page.url() === at && receiptWords.test(words) ? words : null;
    },
    async submit(actions, beforeSubmit) {
      // Read again right before the press (NS-256), on the last section only.
      const before = await readSection();
      if (!before.ok) return before;
      if (!before.last || before.shape !== planned) return UNKNOWN;
      if (!(await holds(actions)) || !(await honeypotEmpty())) return UNKNOWN;
      const button = await only(S.sectionSubmit);
      if (!button || submittedFrom || !onHost()) return UNKNOWN;
      await beforeSubmit?.();
      submittedFrom = new URL(page.url()).pathname.replace(/\/$/, "");
      await button.press("Enter");
      // Once pressed it is never pressed again: the page either leaves the section or keeps it.
      // A challenge shown after the press is a page it left to (the security review on 3d-1): the
      // form may have gone out, so it is never answered as "nothing pressed".
      for (let i = 0; i < VIEW_TRIES; i++) {
        await page.waitForTimeout(VIEW_WAIT_MS);
        const after = await readSection().catch((): Section => UNKNOWN);
        if (!after.ok || after.shape !== before.shape) return { ok: true, value: "left" };
      }
      return { ok: true, value: "stayed" };
    },

    async next(actions) {
      // Read again right before the press (NS-256): the same section, every value still there,
      // the honeypot still empty.
      const before = await readSection();
      if (!before.ok) return before;
      if (before.last || !(await holds(actions)) || !(await honeypotEmpty())) return UNKNOWN;
      const button = await only(S.sectionNext);
      if (!button) return UNKNOWN;
      await button.press("Enter");
      // The next section is one with other fields; the same one after the wait (a field the site
      // refused) is unknown.
      for (let i = 0; i < VIEW_TRIES; i++) {
        await page.waitForTimeout(VIEW_WAIT_MS);
        const after = await readSection().catch((): Section => UNKNOWN);
        if (after.ok && after.shape !== before.shape) return { ok: true, value: "next" };
        if (!after.ok && "challenge" in after) return after;
      }
      return UNKNOWN;
    },
  };
}
