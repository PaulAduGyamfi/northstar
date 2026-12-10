import { type CollectedPage, checkCollected, collectPage } from "../browser/collect.js";
import {
  checkOracleView,
  collectOracleView,
  ORACLE_PIN_LENGTH,
} from "../browser/oracle-collect.js";
import type { OracleSignInSite } from "./oracle-run.js";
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
}

export type OracleSiteOptions = {
  page: OraclePage;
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
} as const;

type Failed = Exclude<SiteStep<never>, { ok: true }>;
const UNKNOWN: Failed = { ok: false, unknown: true };

type View = Awaited<ReturnType<OracleSignInSite["view"]>>;

// The in-page readers, passed as they are so Playwright runs each from its own source; the
// element Playwright hands them is unused (each reads the whole document).
const readView = collectOracleView as unknown as (root: unknown) => unknown;
const readSignals = collectPage as unknown as (root: unknown) => CollectedPage;

export function createOracleSite(options: OracleSiteOptions): OracleSignInSite {
  const { page, host } = options;
  // The notice `readTerms` handed the engine: the box is ticked only after it was read.
  let termsRead = false;

  const onHost = (): boolean => {
    try {
      return new URL(page.url()).host === host;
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

  return {
    view,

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
  };
}
