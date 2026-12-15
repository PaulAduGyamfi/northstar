import { sameWorkdayJob } from "@northstar/domain";
import type { VaultSecret } from "../../vault/secret.js";
import type { AccountSite, Notice, SiteStep } from "./run.js";
import {
  checkWorkdayView,
  collectWorkdayView,
  type DialogOpener,
  findOpener,
  type ViewCheck,
  WORKDAY_MARKERS,
  type WorkdayRoot,
  type WorkdayView,
} from "./workday.js";

// Workday's side of the account steps (NS-322 slice 3b, ADR-0039 item 2): the engine's
// `AccountSite` on one browser page already on the tenant's career site. It acts only on a view
// `checkWorkdayView` recognized, only through the markers it answered, inside the one dialog
// (`[role="dialog"] [data-automation-id="…"]`, exactly one match by the browser's own count), and
// reads the view again right before it presses (NS-256). It never fills the robots-only field,
// never presses the hidden submit, never ticks a box the check didn't answer, and never signs in
// through a third party (ACC-010).
//
// The members of Playwright's Locator and Page this uses; a real Page satisfies them.
export interface WorkdayLocator {
  count(): Promise<number>;
  nth(index: number): WorkdayLocator;
  fill(value: string): Promise<void>;
  inputValue(): Promise<string>;
  click(): Promise<void>;
  check(): Promise<void>;
  isChecked(): Promise<boolean>;
  // The words a person sees, never hidden text.
  innerText(): Promise<string>;
  evaluate<R>(fn: (root: WorkdayRoot) => R): Promise<R>;
}
export interface WorkdayPage {
  url(): string;
  locator(selector: string): WorkdayLocator;
  // A short pause while a view renders after a press.
  waitForTimeout(ms: number): Promise<void>;
}

export type WorkdaySiteOptions = {
  page: WorkdayPage;
  // The tenant's own host (`acme.wd5.myworkdayjobs.com`): the page must stay on it.
  host: string;
  // A plain label for the verification window ("Acme").
  tenantLabel: string;
  application?: { url: string; navigate: (url: string) => Promise<void> };
};

// How long a view may take to show after a press: VIEW_TRIES reads, VIEW_WAIT_MS apart.
const VIEW_TRIES = 10;
const VIEW_WAIT_MS = 200;
// At most this many openers pressed to reach a view: the page's "Sign In", email sign-in, then
// "Create Account" or "Forgot your password?".
const MAX_OPENERS = 3;

// A step that couldn't act: Paul's challenge, or a page the checks don't recognize.
type Failed = Exclude<SiteStep<never>, { ok: true }>;
const UNKNOWN: Failed = { ok: false, unknown: true };
const CAPTCHA: Failed = { ok: false, challenge: "captcha" };

const inline = '[data-automation-id="applyFlowPage"] [data-automation-id="signInContent"]';
const anywhere = (marker: string) => `[data-automation-id="${marker}"]`;

// Follow only this exact employer site's activation path. Never use a
// redirect supplied by an email. Resume the approved job from the package.
export function activationUrl(application: string, link: string): string | null {
  try {
    const expected = new URL(application);
    const target = new URL(link);
    const site = expected.pathname.replace(/^\/[a-z]{2}-[A-Z]{2}\//, "/").split("/")[1];
    const match =
      /^\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w.-]+)\/activate\/[A-Za-z0-9._~-]{16,1024}\/?$/.exec(
        target.pathname,
      );
    if (
      target.origin !== expected.origin ||
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      !match ||
      match[1] !== site
    )
      return null;
    return target.origin + target.pathname;
  } catch {
    return null;
  }
}
export function createWorkdaySite(options: WorkdaySiteOptions): AccountSite {
  const { page, host, application } = options;
  const inDialog = (marker: string) =>
    application
      ? `:is([role="dialog"], ${inline}) ${anywhere(marker)}`
      : `[role="dialog"] ${anywhere(marker)}`;

  // The page is still on the tenant's own host.
  const onHost = (): boolean => {
    try {
      const url = new URL(page.url());
      return (
        url.protocol === "https:" &&
        url.host === host &&
        !url.username &&
        !url.password &&
        (!application || sameWorkdayJob(application.url, page.url()))
      );
    } catch {
      return false;
    }
  };

  // The reader's answer for the page as it is now, or null off the host.
  const read = async (): Promise<unknown> =>
    onHost() ? page.locator(":root").evaluate(collectWorkdayView) : null;

  // Exactly one element by the browser's own count (it sees inside shadow roots, the reader
  // doesn't), or null. Off the host, nothing: every type, tick and press goes through this, so the
  // host is asked again right before each one.
  const only = async (selector: string): Promise<WorkdayLocator | null> => {
    if (!onHost()) return null;
    const found = page.locator(selector);
    return (await found.count()) === 1 ? found : null;
  };

  // The notice the check placed, as a person sees it, or null. The browser must count exactly as
  // many notices in the dialog as the reader did, so a notice hidden in a shadow root can't shift
  // which one is read.
  const noticeText = async (answer: unknown, index: number): Promise<string | null> => {
    const marker = WORKDAY_MARKERS.notice;
    // `answer` passed `checkWorkdayView` in `openTo` or the re-read, so its shape is checked.
    const items = (answer as { items: { marker: string }[] }).items;
    const at = page.locator(inDialog(marker));
    if ((await at.count()) !== items.filter((i) => i.marker === marker).length) return null;
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered words where shown are what Paul agrees to; Playwright falls back to the node's text where it isn't rendered.
    return (await at.nth(index).innerText()).trim();
  };
  // The notice text `openSignUp` handed the engine: the box is ticked only under that same text.
  let shownNotice: string | null = null;

  // Something sits in the dialog's CAPTCHA slot or a frame: a challenge, whatever the view.
  const challenged = (answer: unknown): boolean => {
    const c = checkWorkdayView(answer, "sign_in");
    return !c.ok && c.problem === "challenge";
  };

  // Presses one opener and waits for the page to answer differently.
  const pressOpener = async (selector: string, before: string): Promise<boolean> => {
    const target = await only(selector);
    if (!target || !onHost()) return false;
    await target.click();
    for (let i = 0; i < VIEW_TRIES; i++) {
      await page.waitForTimeout(VIEW_WAIT_MS);
      if (JSON.stringify(await read()) !== before) return true;
    }
    return false;
  };

  // The choice of application method is a separate page. Never choose
  // third-party sign-in, reuse an old application or open a different job.
  const applicationReady = async () => {
    let pressed = false;
    for (let i = 0; i < 80 && onHost(); i++) {
      if (
        (await page.locator(inline).count()) === 1 ||
        (await signedIn()) ||
        (await page.locator('[role="dialog"] [data-automation-id="email"]').count()) === 1
      )
        return true;
      const manual = await only(
        '[data-automation-id="applyAdventurePage"] [data-automation-id="applyManually"]:visible',
      );
      if (!pressed && manual && onHost()) {
        pressed = true;
        await manual.click();
      }
      await page.waitForTimeout(250);
    }
    return false;
  };
  const signedIn = async () =>
    onHost() &&
    (await page
      .locator(
        '[data-automation-id="applyFlowPage"] [data-automation-id="bottom-navigation-next-button"]:visible',
      )
      .count()) === 1 &&
    (await page
      .locator('[data-automation-id="signInContent"],input[type="password"],[role="dialog"]')
      .count()) === 0;
  const outcome = async () => {
    if (!application) return "unknown";
    for (let i = 0; i < 60 && onHost(); i++) {
      await page.waitForTimeout(250);
      if (await signedIn()) return "signed_in";
      if (challenged(await read())) return "captcha";
      const notice = await only('[data-automation-id="applyFlowPage"]');
      if (!notice) continue;
      // biome-ignore lint/performance/useDomNodeTextContent: only visible confirmation text counts.
      const words = await notice.innerText();
      if (/account (?:already )?exists|email (?:address )?is already in use/i.test(words))
        return "exists";
      if (
        /check your (?:e-?mail|inbox)|verify your (?:candidate account|e-?mail)|verification (?:link|e-?mail) (?:was|has been) sent/i.test(
          words,
        )
      )
        return "verify";
    }
    return "unknown";
  };

  // Opens the dialog to the wanted view through the recorded openers, and checks it.
  const openTo = async (
    view: WorkdayView,
  ): Promise<{ ok: true; check: Extract<ViewCheck, { ok: true }>; answer: unknown } | Failed> => {
    if (application && !(await applicationReady())) return UNKNOWN;
    for (let pressed = 0; ; pressed++) {
      const answer = await read();
      if (!onHost()) return UNKNOWN;
      const check = checkWorkdayView(answer, view);
      if (check.ok) return { ok: true, check, answer };
      if (challenged(answer)) return CAPTCHA;
      if (pressed >= MAX_OPENERS) return UNKNOWN;
      const before = JSON.stringify(answer);
      let opener: string | null = null;
      if (answer === null) {
        // No dialog yet: the page's own "Sign In", outside any dialog, exactly once.
        const marker = WORKDAY_MARKERS.openSignIn;
        if ((await page.locator(inDialog(marker)).count()) === 0) opener = anywhere(marker);
      } else {
        const next = nextOpener(answer, view);
        if (next) opener = inDialog(WORKDAY_MARKERS[next]);
      }
      if (!opener || !(await pressOpener(opener, before))) return UNKNOWN;
    }
  };

  // Types into one field the check answered, and reads it back.
  const type = async (view: WorkdayView, marker: string, value: string): Promise<boolean> => {
    // The view is read again right before each keystroke, not only the host.
    if (!checkWorkdayView(await read(), view).ok) return false;
    const field = await only(inDialog(marker));
    if (!field || !onHost()) return false;
    await field.fill(value);
    return (await field.inputValue()) === value;
  };

  // Read again before pressing. Only a click that actually ran can be followed by a status check.
  const press = async (view: WorkdayView): Promise<Failed | null> => {
    const again = checkWorkdayView(await read(), view);
    if (!again.ok) return again.problem === "challenge" ? CAPTCHA : UNKNOWN;
    const target = await only(inDialog(again.press));
    if (!target || !onHost()) return UNKNOWN;
    await target.click();
    return null;
  };

  return {
    confirmSession: Boolean(application),
    senderDomains: application ? ["myworkday.com"] : [],
    linkHosts: application ? [host] : [],
    tenantLabel: options.tenantLabel,
    ats: "Workday",

    async openSignUp() {
      const opened = await openTo("create_account");
      if (!opened.ok) return opened;
      const { check } = opened;
      if (check.consent === null || check.notice === null) return UNKNOWN;
      // The notice is the `richText` at the place the check answered, never the first one.
      if (application) {
        const expand = await only(inDialog("createAccountExpandButton"));
        if (expand) {
          // biome-ignore lint/performance/useDomNodeTextContent: read only the visible toggle.
          if (/^read more$/i.test((await expand.innerText()).trim())) await expand.click();
          if (!checkWorkdayView(await read(), "create_account").ok) return UNKNOWN;
        }
      }
      const text = await noticeText(opened.answer, check.notice);
      if (text === null || (application && noticeKind(text) !== "terms")) return UNKNOWN;
      shownNotice = text;
      const notice: Notice = {
        id: check.consent,
        // The account's terms box, by its own marker and a fixed word list (ADR-0039 item 5).
        kind: noticeKind(text),
        required: check.consentRequired,
        // Paul allowed ticking this one box though the site doesn't mark it required (2026-12-09).
        tickAllowed: true,
        url: page.url(),
        text,
      };
      return { ok: true, value: { notices: [notice] } };
    },

    async submitSignUp({ email, password, tick }) {
      const opened = await openTo("create_account");
      if (!opened.ok) return opened;
      const { check } = opened;
      if (!(await typeAll((m, v) => type("create_account", m, v), check, email, password, true)))
        return UNKNOWN;
      // Re-read with the box still unticked (the check refuses a ticked one), then tick only the
      // answered box when the engine kept its notice, only under the very text it kept (a page
      // that changed its notice since gets nothing ticked), and see it took.
      const answer = await read();
      const again = checkWorkdayView(answer, "create_account");
      if (!again.ok) return again.problem === "challenge" ? CAPTCHA : UNKNOWN;
      let ticked = false;
      if (again.consent !== null && tick.includes(again.consent)) {
        if (again.notice === null || shownNotice === null) return UNKNOWN;
        if ((await noticeText(answer, again.notice)) !== shownNotice) return UNKNOWN;
        const box = await only(inDialog(again.consent));
        if (!box || !onHost()) return UNKNOWN;
        await box.check();
        if (!(await box.isChecked())) return UNKNOWN;
        ticked = true;
      }
      // Read the view again right before the press (NS-256), with the box as this step left it: a
      // page that answered the tick with a new box or field is sent nothing.
      const lastAnswer = await read();
      const last = checkWorkdayView(lastAnswer, "create_account", { ticked });
      if (!last.ok) return last.problem === "challenge" ? CAPTCHA : UNKNOWN;
      if (
        application &&
        (!ticked ||
          last.notice === null ||
          !shownNotice ||
          (await noticeText(lastAnswer, last.notice)) !== shownNotice)
      )
        return UNKNOWN;
      const target = await only(inDialog(last.press));
      if (!target || !onHost()) return UNKNOWN;
      await target.click();
      const state = await outcome();
      if (state === "verify") return { ok: true, value: "sent" };
      if (state === "signed_in") return { ok: true, value: "signed_in" };
      if (state === "exists") return { ok: true, value: "exists" };
      return state === "captcha" ? CAPTCHA : UNKNOWN;
    },

    async signIn({ email, password }) {
      if (application && (await signedIn())) return { ok: true, value: "signed_in" };
      const opened = await openTo("sign_in");
      if (!opened.ok) return opened;
      if (!(await typeAll((m, v) => type("sign_in", m, v), opened.check, email, password, false)))
        return UNKNOWN;
      const result = await press("sign_in");
      if (result || !application) return result ?? UNKNOWN;
      const state = await outcome();
      if (state === "signed_in" || state === "verify") return { ok: true, value: state };
      return state === "captcha" ? CAPTCHA : UNKNOWN;
    },

    async requestReset(email) {
      const opened = await openTo("forgot_password");
      if (!opened.ok) return opened;
      if (!(await type("forgot_password", WORKDAY_MARKERS.email, email))) return UNKNOWN;
      return (await press("forgot_password")) ?? UNKNOWN;
    },

    // Not recorded yet: nothing is typed or opened.
    async finishReset() {
      return UNKNOWN;
    },
    async enterVerification({ secret, kind }) {
      if (!application || kind !== "link" || !onHost()) return UNKNOWN;
      const target = activationUrl(application.url, secret.reveal());
      if (!target) return UNKNOWN;
      await application.navigate(target);
      if (new URL(page.url()).origin !== new URL(application.url).origin) return UNKNOWN;
      await application.navigate(application.url);
      if (!(await applicationReady())) return UNKNOWN;
      // Some career sites return to the registration panel after activation.
      // Open its sign-in panel; never send a second registration.
      if (await signedIn()) return { ok: true, value: "done" };
      const login = await openTo("sign_in");
      return login.ok ? { ok: true, value: "done" } : login;
    },
    async resend() {
      return UNKNOWN;
    },
  };
}

// Fills the view's email and password fields (and the second password on sign-up). The password
// is revealed only here, where it is typed.
async function typeAll(
  type: (marker: string, value: string) => Promise<boolean>,
  check: Extract<ViewCheck, { ok: true }>,
  email: string,
  password: VaultSecret,
  twice: boolean,
): Promise<boolean> {
  const wanted = twice ? ["email", "password", "verifyPassword"] : ["email", "password"];
  if (wanted.some((m) => !(m in check.fields))) return false;
  if (!(await type(WORKDAY_MARKERS.email, email))) return false;
  if (!(await type(WORKDAY_MARKERS.password, password.reveal()))) return false;
  return !twice || (await type(WORKDAY_MARKERS.verifyPassword, password.reveal()));
}

// What the account box's notice is, from fixed words (ADR-0039 item 5): any marketing word makes
// it marketing (never ticked), else a terms or privacy word makes it terms, else code can't tell
// (never ticked on a guess).
const MARKETING_WORDS =
  /\b(marketing|newsletters?|promotions?|promotional|offers|subscribe|job alerts?|advertis\w*)\b/i;
const TERMS_WORDS = /\b(terms|conditions|privacy|policy|agree)\b/i;
export function noticeKind(text: string): "terms" | "marketing" | null {
  if (MARKETING_WORDS.test(text)) return "marketing";
  return TERMS_WORDS.test(text) ? "terms" : null;
}

// The next recorded opener toward a view, or null when none on screen leads there.
function nextOpener(answer: unknown, view: WorkdayView): DialogOpener | null {
  // The choice of Google, LinkedIn or email: only email (ACC-010).
  if (findOpener(answer, "signInWithEmail")) return "signInWithEmail";
  if (view === "create_account" && findOpener(answer, "createAccount")) return "createAccount";
  if (view === "forgot_password" && findOpener(answer, "forgotPassword")) return "forgotPassword";
  if (view === "sign_in" && findOpener(answer, "backToSignIn")) return "backToSignIn";
  return null;
}
