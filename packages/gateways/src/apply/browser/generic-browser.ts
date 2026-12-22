import { isIP } from "node:net";
import {
  accountTenantOf,
  byHandHost,
  fieldListSha256,
  type GenericField,
  type GenericFormPage,
  genericHost,
  hostedFormHost,
  hostedFormMatches,
  hostedReceiptPath,
  oracleTenantOf,
  portalTenant,
  type SiteAnswer,
  sameFormAfterFill,
  sameWorkdayJob,
  workdayApplication,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import type { OracleSignInSite } from "../accounts/oracle-run.js";
import type { OracleSectionSite } from "../accounts/oracle-sections.js";
import { createOracleSite, type OracleLocator, type OraclePage } from "../accounts/oracle-site.js";
import { portalSite } from "../accounts/portal-site.js";
import type { AccountSite } from "../accounts/run.js";
import {
  createWorkdaySite,
  type WorkdayLocator,
  type WorkdayPage,
} from "../accounts/workday-site.js";
import { shownText } from "../adapters/adapter.js";
import { ASHBY_CONFIRMATION_WORDS } from "../ashby-confirmation.js";
import { hasApplicationReceipt, receiptWords } from "../generic-confirmation.js";
import type {
  GenericFill,
  GenericFormDriver,
  GenericPageState,
  GenericUpload,
} from "../generic-driver.js";
import { ASHBY_APPLY_HOST } from "../guard.js";
import {
  ASHBY,
  ASHBY_LOCATION_LOCATOR,
  checkAshbyCollected,
  collectAshbyPage,
} from "./ashby-collect.js";
import {
  ashbyChoose,
  ashbyFormsLeft,
  ashbyPickPlace,
  ashbyPlaceSettled,
  ashbyValueOf,
  sameWords,
  showAshbyValidation,
} from "./ashby-fill.js";
import {
  challengeOf,
  checkCollected,
  collectPage,
  type DomDocument,
  formProblem,
} from "./collect.js";
import {
  DriverError,
  type DriverPage,
  type DriverRoute,
  onHosts,
  readShownWords,
  shownWords,
} from "./driver.js";
import { invalidKinds, readInvalid } from "./form-validity.js";
import { checkGenericCollected, collectGenericPage } from "./generic-collect.js";
import { collectApplyEntries, nextApplyEntry, sameApplyEntry } from "./generic-entry.js";
import {
  checkAnswered,
  documentOf,
  leverCheckAnswered,
  leverDocument,
  sendAnswer,
} from "./lever-check.js";
import {
  leverPickPlace,
  leverPlaceBox,
  leverPlaceSettled,
  leverSpellings,
  placeSpellings,
} from "./lever-place.js";
import { openPosting, settle } from "./navigation.js";
import { leverSiteAnswer } from "./site-answer.js";
import {
  checkedStep,
  WORKDAY_FLOW,
  WORKDAY_NEXT,
  workdayStep,
  workdayValue,
} from "./workday-application.js";

// The general form filler's browser driver (NS-316 slice 7b, ADR-0034 items 5 and 7):
// `GenericFormDriver` over one browser page, bound to the apply URL's host alone. Like the
// deterministic driver it only reports what it sees (ADR-0003): a challenge comes back as one,
// never solved, and after `close()` nothing more happens on the page.
//
// The host comes from a posting, so it is untrusted (item 7). Before `goto` the host must pass
// `genericHost`, not be prohibited, and resolve to public addresses only; every main-frame
// navigation is checked again, and every request the page makes (scripts, XHR, iframes) to a
// non-public IP literal or to `localhost` is aborted. Chromium resolves names itself, so DNS
// rebinding stays ADR-0034's accepted risk. The address checks are ports the worker binds to
// `packages/sources`' rules (slice 7c); they are required, so a wiring can't leave them out.
//
// The form is read with `collectGenericPage` and judged with `collectPage`'s facts for the SAME
// form index (`formProblem`), never a form the deterministic reader would pick. A form that needs
// a place locator (`@<index>`) is refused for now (`unnamed_fields`): filling by place is a later
// slice. Every value is read back before the click, and the form is read again right before it.

const FORM_PROBLEM = "northstar.apply.form_problem";
// How many optional fields the page keeps hidden were left out of the form (NS-520): a count only.
const UNDRAWN_FIELDS = "northstar.apply.undrawn_fields";
// Ashby's application page has no <form> (NS-373): on its host the page is read with
// `collectAshbyPage`, fields are found page-wide (the reader checked each locator names exactly its
// own control in the application container), and the one submit button is Ashby's own class.
const NO_FORM = -1;
const WORKDAY_STEP = -2;
const FORMS = "xpath=//form";
const SUBMIT_SELECTOR = 'button[type="submit"], input[type="submit"], button:not([type])';
// Lever's host and its shown "Submit application" button (NS-467): pressed instead of the form's
// hidden hCaptcha submit, which Lever's own script presses after its invisible check.
export const LEVER_HOST = "jobs.lever.co";
// Lever's cookie notice (NS-521, its public receipt pages) has untyped "Dismiss", "Accept" and
// "Deny" buttons that stay on the receipt page. They are no form's submit button, so on Lever alone
// they don't keep a sent form from counting as gone. Any other button, or any <form>, still does.
const LEVER_LEFT =
  'button[type="submit"], input[type="submit"], button:not([type]):not(.cc-btn.cc-dismiss, .cc-btn.cc-allow, .cc-btn.cc-deny)';
const LEVER_SUBMIT = 'button[type="button"]#btn-submit';
const DEFAULT_STEP_TIMEOUT_MS = 60_000;
// The initial request can leave Ashby's spinner up longer than the receipt takes: recorded
// between 5 s and 61 s on the same postings (NS-462). The gateway still bounds the entire open
// step, including navigation (`ASHBY_OPEN_TIMEOUT_MS`).
const ASHBY_INITIAL_FORM_WAIT_MS = 120_000;
const ASHBY_RENDER_WAIT_MS = 5_000;
// A cleared check can start a slow submission request. This is read-only time:
// it grants neither another press nor extra time to interact with a challenge.
const ASHBY_RECEIPT_WAIT_MS = 30_000;
// How long after the one press a person may work on the site's check in the app (ADR-0061).
export const LIVE_CHECK_MS = 120_000;
// How long the site's script then has to send the form. The check, this and the page settling fit
// in the gateway's submit step with room for the filling before them (`SUBMIT_TIMEOUT_MS`).
const AFTER_CHECK_SEND_MS = 30_000;
const ASHBY_RENDER_POLL_MS = 250;
const ENTRY_HOPS = 2;
const ENTRY_POLLS = 24;
const ENTRY_POLL_MS = 250;
// How often a hosted page is looked at while its script sends the form (NS-529).
const HOSTED_SEND_POLL_MS = 250;

function ashbyFormGone(left: unknown): boolean {
  return (
    typeof left === "object" &&
    left !== null &&
    "forms" in left &&
    left.forms === 0 &&
    "buttons" in left &&
    left.buttons === 0
  );
}

// Short settle after Ashby's file-attachment mutation finishes so React commits its state update
// before the final form recheck and submit click.
const ASHBY_ATTACHMENT_SETTLE_MS = 150;
// The most host names one session may have looked up; any further name is blocked.
const MAX_NAMES = 500;
const MIME: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

// The address checks, bound by the worker to `packages/sources`' own rules.
export type AddressChecks = {
  // Whether an IP literal is a public address (`isPublicAddress`).
  isPublicAddress(address: string): boolean;
  // Whether a host name resolves to public addresses only (`safeFetch`'s rule).
  resolvesPublic(host: string): Promise<boolean>;
  // Whether a host is a site whose terms forbid this (`termsFor(...) === "prohibited"`).
  prohibited(host: string): boolean;
};

// A WebSocket the page opens, as Playwright's `WebSocketRoute` shows it: `page.route` never sees
// one, so it has its own guard.
export interface GuardWebSocket {
  url(): string;
  connectToServer(): unknown;
  close(options?: { code?: number; reason?: string }): Promise<void>;
}
// The browser context the page lives in (Playwright's `BrowserContext`). The guard sits here, not
// on the page, so a popup or any other page of the context is covered from its first request.
export interface GuardContext {
  route(url: string, handler: (route: DriverRoute) => Promise<void>): Promise<unknown>;
  routeWebSocket(
    url: string,
    handler: (ws: GuardWebSocket) => Promise<void> | void,
  ): Promise<unknown>;
}

export type GenericDriverOptions = {
  page: DriverPage;
  // Required: the guard must cover every page of the context, WebSockets included.
  context: GuardContext;
  // The apply URL's host: the only one the page may navigate to (item 7).
  host: string;
  checks: AddressChecks;
  stepTimeoutMs?: number;
  // The browser has a window a person can type in (NS-597, ADR-0098): the typed values are read
  // back once more right before the press, so a stray keystroke never goes out as approved.
  visible?: boolean;
  onClose?: () => Promise<void>;
  // The same page as Workday's account steps see it (NS-322 slice 3d-2b): the launcher passes
  // the real page as both. Without it the driver has no account view.
  accountPage?: WorkdayPage;
  // The same page as Oracle's views see it (NS-391 slice 3d), passed by the launcher too. Without
  // it the driver has no Oracle view.
  oraclePage?: OraclePage;
  verifyChallenge?: (
    active: () => boolean,
    kind: "captcha" | "mfa",
    deadline: number,
  ) => Promise<void>;
  // Its `finish` may answer Ashby's answer as a fixed code (NS-562); a stand-in may answer none.
  observeAshbyPosts?: () => {
    finish: () => Promise<SiteAnswer | undefined> | SiteAnswer | undefined;
  };
  waitForAshbyAttachment?: (timeoutMs: number) => Promise<boolean>;
};

// Oracle's view of the page, with the driver's own guard before every action, as for Workday's.
function guardedOracleLocator(locator: OracleLocator, guard: () => void): OracleLocator {
  const guarded =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      guard();
      return f(...a);
    };
  return {
    count: guarded(() => locator.count()),
    nth: (index) => guardedOracleLocator(locator.nth(index), guard),
    fill: guarded((value: string) => locator.fill(value)),
    inputValue: guarded(() => locator.inputValue()),
    click: guarded(() => locator.click()),
    press: guarded((key: string) => locator.press(key)),
    isChecked: guarded(() => locator.isChecked()),
    isVisible: guarded(() => locator.isVisible()),
    getAttribute: guarded((name: string) => locator.getAttribute(name)),
    // biome-ignore lint/performance/useDomNodeTextContent: Playwright's innerText, the words a person sees, as oracle-site.ts reads them.
    innerText: guarded(() => locator.innerText()),
    evaluate: <R>(fn: (root: unknown) => R) => {
      guard();
      return locator.evaluate(fn);
    },
  };
}

function guardedOraclePage(page: OraclePage, guard: () => void): OraclePage {
  return {
    url: () => page.url(),
    locator: (selector) => guardedOracleLocator(page.locator(selector), guard),
    waitForTimeout: async (ms) => {
      guard();
      return page.waitForTimeout(ms);
    },
    evaluate: async (fn, arg) => {
      guard();
      return page.evaluate(fn, arg);
    },
  };
}

// The account view's page, with the driver's own guard before every action: after `close()` or a
// screenshot (NS-358) no new action starts, as for the form's own steps.
function guardedLocator(locator: WorkdayLocator, guard: () => void): WorkdayLocator {
  return {
    count: async () => {
      guard();
      return locator.count();
    },
    nth: (index) => guardedLocator(locator.nth(index), guard),
    fill: async (value) => {
      guard();
      return locator.fill(value);
    },
    inputValue: async () => {
      guard();
      return locator.inputValue();
    },
    click: async () => {
      guard();
      return locator.click();
    },
    check: async () => {
      guard();
      return locator.check();
    },
    isChecked: async () => {
      guard();
      return locator.isChecked();
    },
    innerText: async () => {
      guard();
      // biome-ignore lint/performance/useDomNodeTextContent: Playwright's innerText, the words a person sees, as workday-site.ts reads them.
      return locator.innerText();
    },
    evaluate: async (fn) => {
      guard();
      return locator.evaluate(fn);
    },
  };
}
function guardedPage(page: WorkdayPage, guard: () => void): WorkdayPage {
  return {
    url: () => page.url(),
    locator: (selector) => guardedLocator(page.locator(selector), guard),
    waitForTimeout: async (ms) => {
      guard();
      return page.waitForTimeout(ms);
    },
  };
}

// A request the page may never make: to `localhost` or a name under it, or to an IP literal that
// isn't public (http, https, ws or wss). A name that isn't an IP literal is checked apart, by what
// it resolves to (`createGenericDriver`'s guard). Exported for its tests.
export function blockedRequest(url: string, isPublicAddress: (a: string) => boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (!["https:", "http:", "wss:", "ws:"].includes(parsed.protocol)) return false;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  return isIP(host) !== 0 && !isPublicAddress(host);
}

// A locator in an error message: the site's own name or id attribute, untrusted and unbounded, so
// only its first 40 characters.
const shown = (locator: string): string => locator.slice(0, 40);

function hasQuery(url: string): boolean {
  try {
    return new URL(url).search !== "";
  } catch {
    return true;
  }
}

// What a control holds now, read in the page: a text field's value, or the places of the chosen
// options among the reader's own list (a select's non-placeholder, enabled options; a group's
// members). `count` is how many elements the locator found.
export type GenericValue = { count: number; text: string | null; chosen: number[] };

// Runs in the page, self-contained like `collectGenericPage`. A locator is resolved the reader's
// way: every element with that name (a group's members, or the one control), else every element
// with that id. `doc` is only for tests.
export function genericValueOf(
  arg: { formIndex: number; locator: string },
  doc?: DomDocument,
): GenericValue {
  const d = doc ?? (globalThis as unknown as { document: DomDocument }).document;
  const form = d.forms[arg.formIndex];
  const found: (DomElement & { value?: string; checked?: boolean })[] = [];
  type DomElement = NonNullable<ReturnType<typeof d.getElementsByTagName>[number]>;
  if (form) {
    for (const by of ["name", "id"]) {
      for (let i = 0; i < form.elements.length; i++) {
        const el = form.elements[i];
        if (el && el.getAttribute(by) === arg.locator) found.push(el);
      }
      if (found.length > 0) break;
    }
  }
  const first = found[0];
  if (!first) return { count: 0, text: null, chosen: [] };
  const tag = first.tagName.toLowerCase();
  const type = (first.getAttribute("type") ?? "").toLowerCase();
  if (tag === "input" && (type === "radio" || type === "checkbox")) {
    const chosen: number[] = [];
    for (let i = 0; i < found.length; i++) if (found[i]?.checked === true) chosen.push(i);
    return { count: found.length, text: null, chosen };
  }
  if (tag === "select" && first.options) {
    const chosen: number[] = [];
    let place = 0;
    for (let o = 0; o < first.options.length; o++) {
      const opt = first.options[o] as { value: string; disabled?: boolean; selected?: boolean };
      if (!opt || opt.value === "" || opt.disabled === true) continue;
      if (opt.selected === true) chosen.push(place);
      place++;
    }
    return { count: found.length, text: null, chosen };
  }
  return {
    count: found.length,
    text: typeof first.value === "string" ? first.value : null,
    chosen: [],
  };
}

// Runs in the page: in a radio or checkbox group of the `expected` size, makes exactly the member
// at `index` (or a checkbox group's members at those places, NS-498) checked, clicking so the
// page's own handlers see it. Returns the group's size.
export function genericChoose(
  arg: {
    formIndex: number;
    locator: string;
    index: number | readonly number[];
    expected: number;
  },
  doc?: DomDocument,
): number {
  const d = doc ?? (globalThis as unknown as { document: DomDocument }).document;
  const form = d.forms[arg.formIndex];
  if (!form) return 0;
  const members: { checked?: boolean; click?(): void; getAttribute(n: string): string | null }[] =
    [];
  for (let i = 0; i < form.elements.length; i++) {
    const el = form.elements[i];
    if (el && el.getAttribute("name") === arg.locator) members.push(el);
  }
  // A group of another size than the approved page's (a disabled or added member) is touched not
  // at all: the places would not line up.
  if (members.length !== arg.expected) return members.length;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m) continue;
    const want = typeof arg.index === "number" ? i === arg.index : arg.index.includes(i);
    if (m.checked !== want && (want || m.getAttribute("type") === "checkbox")) m.click?.();
  }
  return members.length;
}

// How often the location box's suggestions are read again while the site looks the place up.
const PLACE_POLL_MS = 250;
// NS-599: a list showing rows, none (or more than one) of them the place, may still be changing
// while the site looks the words up. It is read again this many times (about 2 s), then the place
// is typed once more, before the pick stops as before. Bounded and within the step's time limit.
const PLACE_SETTLE_POLLS = 8;
const PLACE_RETYPES = 1;
// Lever's place lookup asks for suggestions from key presses, not from a pasted value (NS-494):
// the place is typed a key at a time, about as fast as a person types.
const LEVER_TYPE_DELAY_MS = 60;

// A read after the press that didn't come back in time (NS-575).
const LATE = Symbol("late");
// How long the read of Lever's check field may take after the press (NS-569).
const CHECK_READ_MS = 2000;

// hCaptcha's own service (NS-480): https on the default port, hcaptcha.com or a subdomain, by the
// parsed host, so a lookalike such as hcaptcha.com.example.net is not it.
export function isHcaptchaService(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return (
      u.protocol === "https:" &&
      u.port === "" &&
      (h === "hcaptcha.com" || h.endsWith(".hcaptcha.com"))
    );
  } catch {
    return false;
  }
}

export function createGenericDriver(options: GenericDriverOptions): GenericFormDriver {
  const { page, host, checks } = options;
  const ashby = host === ASHBY_APPLY_HOST;
  const hosted = hostedFormHost(host);
  // While discovering and filling, a same-host navigation can still be another posting.
  // Only the actual submit may leave this page to reach the receipt.
  let pinned: string | null = null;
  // A submit listener can replace the action after the last DOM check. Recheck
  // the destination on the outgoing request while the receipt page loads.
  let hostedPress: string | null = null;
  let posted = false;
  // NS-569: how many requests the page made to Lever's check after the press (a count, no more).
  let checkAsked = 0;
  // NS-595: after a send, whether the page was a new document since the press (the site's answer).
  let answeredWithNewPage = false;
  // NS-562: the site's answer to the last press, one fixed code, or null when none was read.
  let siteAnswer: SiteAnswer | null = null;
  // NS-569: how many form sends this guard refused after the press (a count, no more).
  let sendRefused = 0;
  // The press's span, kept so a POST that goes out late is still recorded on it.
  let pressSpan: ReturnType<typeof trace.getActiveSpan>;
  const onEntry = (url: string, request = false): boolean => {
    if (pinned === null) return true;
    if (hosted) return hostedFormMatches(pinned, url);
    return sameApplyEntry(pinned, url, request);
  };
  const timeout = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  page.setDefaultTimeout(timeout);
  let closed = false;
  // Set by `screenshot` (NS-358): from then on no new action starts, as after close. An action
  // already under way runs on, so the gateway takes no picture after a timeout.
  let stopped = false;
  let privateVerification = false;
  const reviewValues: { label: string; value: string }[] = [];
  let workdaySubmitted = false;
  let accountJob: string | undefined;
  const onAccountJob = () =>
    !accountJob || accountJob === page.url() || sameWorkdayJob(accountJob, page.url());
  let approvedPage: string | null = null;
  // Why the last `open` answered another page (NS-461): a reader's fixed code only, never text.
  let lastProblem: string | null = null;
  let routed = false;
  // Another page because the page ended somewhere it shouldn't (NS-461): off the apply host, or
  // off this posting on it. Only the fixed code is kept, never the URL.
  const elsewhere = (at: string): GenericPageState => {
    lastProblem = genericHost(at) !== host ? "off_host" : "other_posting";
    return { kind: "page", url: at };
  };
  let blockQueryNavigation = false;
  // The form `open` read: its index, the page's form count, and the page as read.
  let form: {
    index: number;
    count: number;
    page: GenericFormPage;
    getMethod: boolean;
    leverPress?: boolean;
  } | null = null;

  const active = (): void => {
    if (closed || stopped) throw new DriverError("the driver was closed");
  };
  const guard = (): void => {
    active();
    if (!onEntry(page.url())) throw new DriverError("the application page changed");
  };

  // What each host name resolves to, asked once per name for the session: a name that resolves
  // to a private address (a wildcard DNS name, an attacker's record) is blocked like the address.
  const resolved = new Map<string, Promise<boolean>>();
  const nameIsPublic = (name: string): Promise<boolean> => {
    let answer = resolved.get(name);
    // A page asking for endless new names gets no more lookups once it has used its share.
    if (answer === undefined && resolved.size >= MAX_NAMES) return Promise.resolve(false);
    if (answer === undefined) {
      answer = checks.resolvesPublic(name).catch(() => false);
      resolved.set(name, answer);
    }
    return answer;
  };
  // Whether a request may go out: never to localhost or a non-public IP literal, and a name only
  // when it resolves to public addresses. A URL it can't read never goes out.
  const allowed = async (url: string): Promise<boolean> => {
    if (blockedRequest(url, checks.isPublicAddress)) return false;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (!["https:", "http:", "wss:", "ws:"].includes(parsed.protocol)) return true;
    const name = parsed.hostname.toLowerCase().replace(/\.$/, "");
    return isIP(name.replace(/^\[|\]$/g, "")) !== 0 || (await nameIsPublic(name));
  };

  // Every request of every page in the context goes through here (item 7), WebSockets included.
  // A server's redirect hops are not seen here: that gap is recorded in the spec and ADR-0034.
  async function guardRequests(): Promise<void> {
    if (routed) return;
    routed = true;
    page.on("popup", (popup) => {
      void popup.close().catch(() => {});
    });
    await options.context.routeWebSocket("**/*", async (ws) => {
      if (await allowed(ws.url())) ws.connectToServer();
      else await ws.close({ code: 1008, reason: "blocked" });
    });
    await options.context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      if (!(await allowed(url))) {
        await route.abort("blockedbyclient");
        return;
      }
      // Lever's invisible hCaptcha (NS-480) asks its own service before Lever's script sends the
      // form: its requests to hCaptcha's hosts go through on Lever's host alone, and are never the
      // form's one POST. A puzzle it then shows is still a challenge, and Paul's.
      if (
        host === LEVER_HOST &&
        !closed &&
        !stopped &&
        !request.isNavigationRequest() &&
        isHcaptchaService(url)
      ) {
        // The check's scripts load with GET; asking it for an answer is a POST.
        if (hostedPress && request.method() === "POST") checkAsked += 1;
        await route.fallback();
        return;
      }
      if (hosted && request.method() !== "GET" && request.method() !== "HEAD") {
        if (
          closed ||
          stopped ||
          !hostedPress ||
          posted ||
          request.method() !== "POST" ||
          !request.isNavigationRequest() ||
          request.frame() !== page.mainFrame() ||
          !hostedFormMatches(hostedPress, url)
        ) {
          // A form send (a navigation POST) this guard refused after the press, for the line below.
          if (hostedPress && request.method() === "POST" && request.isNavigationRequest())
            sendRefused += 1;
          await route.abort("blockedbyclient");
          return;
        }
        posted = true;
        pressSpan?.setAttribute("northstar.apply.form_posted", true);
      }
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        if (
          hostedPress &&
          !hostedFormMatches(hostedPress, url) &&
          (!posted || !hostedReceiptPath(hostedPress, url))
        ) {
          await route.abort("blockedbyclient");
          return;
        }
        // The page itself stays on the apply host, which must still resolve to public addresses.
        const ok =
          onHosts([host], url) && onEntry(url, true) && !(blockQueryNavigation && hasQuery(url));
        if (!ok) {
          await route.abort("blockedbyclient");
          return;
        }
      }
      await route.fallback();
    });
  }

  // Reads the page: a challenge, the approved-shape form, or any other page. `quiet` (the read after
  // a press) leaves the span's form problem alone: there it means only "the opened form was refused",
  // and a thank-you page is no refused form.
  async function read(
    quiet = false,
    opening = false,
  ): Promise<
    | { kind: "challenge"; state: GenericPageState }
    | {
        kind: "form";
        index: number;
        count: number;
        page: GenericFormPage;
        getMethod: boolean;
        leverPress?: boolean;
        undrawn?: number;
      }
    | { kind: "other"; ashbyProblem?: string; genericProblem?: string }
  > {
    guard();
    if (!onHosts([host], page.url())) throw new DriverError("the page left the apply host");
    const collected = checkCollected(await page.evaluate(collectPage, "facts"));
    const challenge = challengeOf(collected.signals);
    if (challenge !== null) return { kind: "challenge", state: { kind: "challenge", challenge } };
    guard();
    if (ashby) {
      const read = checkAshbyCollected(await page.evaluate(collectAshbyPage, null), page.url());
      if (!read.ok) {
        if (!quiet) trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, read.problem);
        return { kind: "other", ashbyProblem: read.problem };
      }
      return { kind: "form", index: NO_FORM, count: 0, page: read.page, getMethod: false };
    }
    if (accountJob && workdayApplication(accountJob)) {
      const step = checkedStep(await page.evaluate(workdayStep, null), host);
      if (!step || !onAccountJob() || workdaySubmitted) return { kind: "other" };
      return { kind: "form", index: WORKDAY_STEP, count: 1, page: step, getMethod: true };
    }
    const generic = checkGenericCollected(
      await page.evaluate(collectGenericPage, null),
      page.url(),
    );
    if (!generic.ok) {
      if (!quiet) trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, generic.problem);
      return { kind: "other", genericProblem: generic.problem };
    }
    if (!quiet && generic.undrawn !== undefined)
      trace.getActiveSpan()?.setAttribute(UNDRAWN_FIELDS, generic.undrawn);
    const facts = collected.facts[generic.formIndex];
    // Both readers walk the page's forms in the same order, in two separate reads: a different
    // count means a script changed the page between them, and nothing is judged on a mix.
    if (facts === undefined || collected.forms.length !== generic.formCount) {
      // A client-rendered form can mount precisely between the two reads. Discard
      // both snapshots and try once more only before any interaction.
      if (opening) return read(quiet);
      throw new DriverError("the page changed while it was read");
    }
    // The generic reader leaves comboboxes to collectPage, which accepts a named input one for the
    // deterministic driver (NS-316 slice 2). This driver can't fill one, so any combobox in the
    // form refuses it: never a field left out of what Paul approves.
    const comboboxes = (collected.forms[generic.formIndex] ?? []).some(
      (c) => c.type === "combobox",
    );
    // Lever (NS-467, its recording): the form's one submit is hCaptcha's hidden button, pressed by
    // the script behind the one shown "Submit application" type=button. Only on Lever's own host
    // and only in exactly that shape is the form taken, and that shown button is what is pressed.
    const judged = formProblem(facts);
    const [only] = facts.submits;
    const leverPress =
      judged === "captcha_submit" &&
      host === LEVER_HOST &&
      facts.submits.length === 1 &&
      only?.captcha === true &&
      only.hidden &&
      facts.leverSubmits === 1;
    const problem =
      (leverPress ? null : judged) ??
      (comboboxes ? "combobox" : null) ??
      (generic.page.fields.some((f) => f.locator.startsWith("@")) ? "unnamed_fields" : null);
    if (problem !== null) {
      if (!quiet) trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, problem);
      return { kind: "other", genericProblem: problem };
    }
    return {
      kind: "form",
      index: generic.formIndex,
      count: collected.forms.length,
      page: generic.page,
      getMethod: facts.getMethod,
      leverPress,
      undrawn: generic.undrawn,
    };
  }

  // The one element a single control's locator finds in its form: by name, else by id.
  async function targetOf(index: number, locator: string) {
    // On Ashby's page there is no form: the page is the scope, and the one match must be the only
    // one in the whole page (the value read back also checks it sits in the application container).
    if (index === WORKDAY_STEP) {
      if (!onAccountJob() || !/^[\w:.-]{1,150}$/.test(locator))
        throw new DriverError("the application field changed");
      const target = page.locator(`${WORKDAY_FLOW} [id="${locator}"]`);
      if ((await target.count()) !== 1) throw new DriverError("the application field changed");
      return target;
    }
    const scope = index === NO_FORM ? page.locator(":root") : page.locator(FORMS).nth(index);
    if (/[\p{Cc}"\\]/u.test(locator))
      throw new DriverError("a locator has a character it can't use");
    for (const attr of ["name", "id"]) {
      const target = scope.locator(`[${attr}="${locator}"]`);
      guard();
      const n = await target.count();
      if (n === 1) return target;
      if (n > 1) throw new DriverError(`${shown(locator)} matches ${n} elements, not one`);
    }
    throw new DriverError(`${shown(locator)} matches no element`);
  }

  async function currentValue(index: number, locator: string): Promise<GenericValue> {
    guard();
    if (index === WORKDAY_STEP) return page.evaluate(workdayValue, locator);
    if (index === NO_FORM) return page.evaluate(ashbyValueOf, { locator });
    return page.evaluate(genericValueOf, { formIndex: index, locator });
  }

  // Whether a control holds exactly the approved value.
  function holds(fill: GenericFill, now: GenericValue): boolean {
    if (fill.kind === "text" || fill.kind === "textarea") return now.text === fill.value;
    // The location box holds the place it shows, as Ashby wrote it from the picked suggestion.
    // NS-599: or one of the same place's other spellings, as Ashby wrote it from the picked row.
    if (fill.kind === "combobox") {
      if (now.text === null) return false;
      const held = now.text.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
      return sameWords(now.text, fill.value) || placeSpellings(fill.value).includes(held);
    }
    const approved = fill.optionIndexes ?? [fill.optionIndex];
    return now.chosen.length === approved.length && now.chosen.every((c, i) => c === approved[i]);
  }

  // The wait for a place box's one suggestion (NS-401, NS-494, NS-599): `read` is the site's own
  // pick helper, whose answer alone decides; this only asks it again. A list with no row yet is
  // waited for; one whose rows don't hold the place exactly once is read again a few times, then
  // the place is typed once more (`retype`); a row that isn't the recorded shape stops at once.
  async function pickPlace<A extends { state: string }>(
    where: string,
    until: number,
    read: () => Promise<A>,
    retype: () => Promise<void>,
  ): Promise<A> {
    let unsettled = 0;
    let retyped = 0;
    for (;;) {
      guard();
      const answer = await read();
      if (answer.state === "match") return answer;
      if (answer.state === "bad") throw new DriverError(`${where} offered no single match (bad)`);
      const late = Date.now() >= until;
      if (answer.state !== "wait") {
        unsettled += 1;
        if (unsettled > PLACE_SETTLE_POLLS || late) {
          if (retyped >= PLACE_RETYPES || late) {
            throw new DriverError(`${where} offered no single match (${answer.state})`);
          }
          retyped += 1;
          unsettled = 0;
          await retype();
          continue;
        }
      } else if (late) throw new DriverError(`${where} offered no places`);
      // The suggestions come from the site's own lookup: ask again shortly.
      await page.waitForTimeout(PLACE_POLL_MS);
    }
  }

  // Ashby's location box (NS-401): type the approved place, wait for the site's own suggestions,
  // and click the one whose words equal it. Nothing else is clicked or pressed: never Enter, never
  // the first or highlighted suggestion. A place the list doesn't offer as written is Paul's.
  async function choosePlace(value: string): Promise<void> {
    if ((await currentValue(NO_FORM, ASHBY_LOCATION_LOCATOR)).count !== 1) {
      throw new DriverError(`${shown(ASHBY_LOCATION_LOCATOR)} isn't on the approved page`);
    }
    const box = page.locator(`[data-field-path="${ASHBY.locationPath}"] input[role="combobox"]`);
    guard();
    if ((await box.count()) !== 1) {
      throw new DriverError(`${shown(ASHBY_LOCATION_LOCATOR)} isn't one box`);
    }
    guard();
    await box.fill(value);
    const until = Date.now() + timeout;
    const where = shown(ASHBY_LOCATION_LOCATOR);
    // Other spellings of the same place, as Ashby writes places ("City, State, Country", NS-599).
    const forms = placeSpellings(value);
    const answer = await pickPlace(
      where,
      until,
      () => page.evaluate(ashbyPickPlace, { path: ASHBY.locationPath, value, forms }),
      async () => {
        // Cleared first, and given a moment, so the site closes the old list before the new one:
        // two lists at once read as no single list (`bad`).
        guard();
        await box.fill("");
        await page.waitForTimeout(PLACE_POLL_MS);
        guard();
        await box.fill(value);
      },
    );
    if (answer.state !== "match") throw new DriverError(`${where} offered no single match`);
    const match = answer;
    // A real pointer press on that one row, as a person's would be (a site may choose on
    // mousedown), found again by the browser's own count: one list, and the row at that place.
    const list = page.locator(`[id="${match.listId}"]`);
    guard();
    if ((await list.count()) !== 1) throw new DriverError(`${where}'s list isn't one list`);
    const row = list.locator('[role="option"]').nth(match.index);
    guard();
    await row.click();
    // The pick must take: the box keeps the place and its list closes. Typed words alone don't.
    for (;;) {
      guard();
      const settled = await page.evaluate(ashbyPlaceSettled, {
        path: ASHBY.locationPath,
        value,
        listId: match.listId,
        forms,
      });
      if (settled) return;
      if (Date.now() >= until) throw new DriverError(`${where} didn't take the picked place`);
      await page.waitForTimeout(PLACE_POLL_MS);
    }
  }

  // The Lever place boxes this fill picked a suggestion in (NS-494): read back as a pick that took,
  // since the box then holds the place as Lever names it, not the typed words.
  let leverPlaced = new Set<string>();

  // Lever's location box (NS-494): type the approved place a key at a time, wait for the site's
  // own suggestions, and click the one row that is that place (its words, or its words and
  // Lever's country code). Nothing else is clicked or pressed: never Enter, never the first row.
  async function chooseLeverPlace(index: number, locator: string, value: string): Promise<void> {
    const where = shown(locator);
    // Typed as keys, a line break would press Enter and a tab would move to the next field: a
    // place never holds one, so such a value is refused before any key (security review).
    if (/\p{Cc}/u.test(value)) throw new DriverError(`${where} has a value it can't type`);
    const box = await targetOf(index, locator);
    if (!box.pressSequentially) throw new DriverError(`${where} can't be typed a key at a time`);
    // Kept as checked, so the retype below types the place or throws, never types nothing.
    const typeKeys = box.pressSequentially.bind(box);
    guard();
    await box.fill("");
    guard();
    await box.pressSequentially(value, { delay: LEVER_TYPE_DELAY_MS });
    // Lever names places by codes ("Bronx, NY, USA"): its spellings of a "City, Region" place
    // first (NS-495), then the same place's other spellings (NS-599).
    const forms = leverSpellings(value);
    const until = Date.now() + timeout;
    const answer = await pickPlace(
      where,
      until,
      () => page.evaluate(leverPickPlace, { index, value, forms }),
      async () => {
        guard();
        await box.fill("");
        await page.waitForTimeout(PLACE_POLL_MS);
        guard();
        await typeKeys(value, { delay: LEVER_TYPE_DELAY_MS });
      },
    );
    if (answer.state !== "match") throw new DriverError(`${where} offered no single match`);
    const match = answer;
    // The page's answer is checked here before it names anything: whole numbers, the row inside
    // the list (it builds the click's selector).
    const { index: at, count } = match;
    if (!Number.isInteger(count) || !Number.isInteger(at) || at < 0 || at >= count) {
      throw new DriverError(`${where}'s list changed`);
    }
    // A real pointer press on that one row, found by its place among all the form's rows in
    // document order (the same list the helper counted), once the browser's own count agrees
    // and the page still gives the same row.
    const rows = page.locator(FORMS).nth(index).locator(".dropdown-location");
    guard();
    if ((await rows.count()) !== count) throw new DriverError(`${where}'s list changed`);
    guard();
    const again = await page.evaluate(leverPickPlace, { index, value, forms });
    if (again.state !== "match" || again.index !== at || again.count !== count) {
      throw new DriverError(`${where}'s list changed`);
    }
    guard();
    await rows.nth(at).click();
    // The pick must take: the box and Lever's hidden field name the place, and the list closed.
    for (;;) {
      guard();
      if ((await page.evaluate(leverPlaceSettled, { index, value, forms })) !== null) break;
      if (Date.now() >= until) throw new DriverError(`${where} didn't take the picked place`);
      await page.waitForTimeout(PLACE_POLL_MS);
    }
    leverPlaced.add(locator);
  }

  // A group of several boxes (NS-498): the first call clears what Paul didn't choose and ticks his
  // first box, and each later call ticks one more, so a page that redraws on a tick can do so
  // before the next. The read-back before the press holds the whole set.
  async function tickSeveral(index: number, field: GenericField, places: readonly number[]) {
    const where = shown(field.locator);
    if (
      field.kind !== "checkbox_group" ||
      index === WORKDAY_STEP ||
      places.length === 0 ||
      places.some((place) => field.options[place] === undefined)
    ) {
      throw new DriverError(`${where} has no such options`);
    }
    const { locator } = field;
    const expected = field.options.length;
    for (let n = 1; n <= places.length; n++) {
      const ticked = places.slice(0, n);
      guard();
      const size =
        index === NO_FORM
          ? await page.evaluate(ashbyChoose, { locator, index: ticked, expected })
          : await page.evaluate(genericChoose, {
              formIndex: index,
              locator,
              index: ticked,
              expected,
            });
      if (size !== expected) throw new DriverError(`${where} changed`);
    }
  }

  async function fillOne(index: number, approved: GenericFormPage, fill: GenericFill) {
    const field = approved.fields.find((f) => f.locator === fill.locator);
    if (!field || field.kind !== fill.kind)
      throw new DriverError(`the form has no ${fill.kind} ${shown(fill.locator)}`);
    if (fill.kind === "text" || fill.kind === "textarea") {
      // On Ashby's page the field is found page-wide: make sure it is still the one in the
      // application container before anything is typed into it.
      if (index === NO_FORM && (await currentValue(index, fill.locator)).count !== 1) {
        throw new DriverError(`${shown(fill.locator)} isn't on the approved page`);
      }
      if (
        fill.kind === "text" &&
        index >= 0 &&
        host === LEVER_HOST &&
        fill.locator === "location" &&
        (await page.evaluate(leverPlaceBox, { index }))
      ) {
        await chooseLeverPlace(index, fill.locator, fill.value);
        return;
      }
      const target = await targetOf(index, fill.locator);
      guard();
      await target.fill(fill.value);
      return;
    }
    if (fill.kind === "combobox" && index === NO_FORM && fill.locator === ASHBY_LOCATION_LOCATOR) {
      if (field.options.length !== 0 || fill.optionIndex !== null) {
        throw new DriverError(`${shown(fill.locator)} has no such option`);
      }
      await choosePlace(fill.value);
      return;
    }
    if (fill.optionIndexes !== undefined) {
      await tickSeveral(index, field, fill.optionIndexes);
      return;
    }
    const option = fill.optionIndex === null ? undefined : field.options[fill.optionIndex];
    if (option === undefined) throw new DriverError(`${shown(fill.locator)} has no such option`);
    if (index === WORKDAY_STEP && fill.kind === "radio_group" && fill.optionIndex !== null) {
      const group = await targetOf(index, fill.locator);
      const radios = group.locator("input[type=radio]");
      if ((await radios.count()) !== field.options.length || !onAccountJob())
        throw new DriverError("the choice list changed");
      guard();
      await radios.nth(fill.optionIndex).click();
      return;
    }
    if (fill.kind === "select") {
      const target = await targetOf(index, fill.locator);
      guard();
      await target.selectOption([{ label: option }]);
      return;
    }
    if ((fill.kind === "radio_group" || fill.kind === "checkbox_group") && index === NO_FORM) {
      guard();
      const size = await page.evaluate(ashbyChoose, {
        locator: fill.locator,
        index: fill.optionIndex as number,
        expected: field.options.length,
      });
      if (size !== field.options.length) throw new DriverError(`${shown(fill.locator)} changed`);
      return;
    }
    if (fill.kind === "radio_group" || fill.kind === "checkbox_group") {
      guard();
      const size = await page.evaluate(genericChoose, {
        formIndex: index,
        locator: fill.locator,
        index: fill.optionIndex as number,
        expected: field.options.length,
      });
      if (size !== field.options.length) throw new DriverError(`${shown(fill.locator)} changed`);
      return;
    }
    throw new DriverError(`${shown(fill.locator)} is a ${fill.kind} field and can't be filled`);
  }

  // Loads a URL on the apply host after the host checks (item 7), with the request guard on.
  // Shared by the form and the account view, so neither can reach a page the other couldn't.
  async function reach(url: string, pin = false, posting = false): Promise<void> {
    guard();
    if (genericHost(url) !== host)
      throw new DriverError("the apply URL isn't on the driver's host");
    if (checks.prohibited(host)) throw new DriverError("the apply host is a prohibited site");
    // A site Paul applies to himself (NS-393): Northstar's browser never loads it, whatever the
    // caller asks, so this holds even if a package or a port were to name it.
    if (byHandHost(host)) throw new DriverError("the apply host is a site Paul applies to himself");
    if (!(await checks.resolvesPublic(host).catch(() => false))) {
      throw new DriverError("the apply host doesn't resolve to public addresses only");
    }
    form = null;
    await guardRequests();
    guard();
    pinned = pin ? url : null;
    if (posting) await openPosting(page, url, timeout, active);
    else {
      // The document, then a short best-effort `load` (NS-460): never a whole page's trackers.
      const started = Date.now();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      active();
      await settle(page, timeout - (Date.now() - started));
      active();
    }
  }

  return {
    async open(url) {
      lastProblem = null;
      // Keep the authenticated tab and the selected application method.
      if (accountJob === undefined) await reach(url, hosted, true);
      else if (accountJob !== url || !onAccountJob()) return elsewhere(page.url());
      let formUrl = page.url();
      if (!onEntry(formUrl)) return elsewhere(formUrl);
      const onRequestedPosting = ashby && new URL(formUrl).pathname === new URL(url).pathname;
      let now = await read(true, true);
      // Generic job descriptions can render the form late or put it behind one or
      // two Apply links. Only navigate to a declared destination on this job. Never
      // run a button handler during preparation, or try another path past a challenge.
      // Dedicated ATSs have their own entry rules. Hosted forms can only wait in place.
      if (accountJob === undefined && (hosted || portalTenant(url)) && !ashby) {
        let hops = 0;
        let polls = 0;
        const seen = new Set([formUrl]);
        const until = Date.now() + Math.min(timeout, ENTRY_POLLS * ENTRY_POLL_MS);
        while (
          now.kind === "other" &&
          (now.genericProblem === "no_form" || now.genericProblem === "unreachable_field")
        ) {
          guard();
          if (page.url() !== formUrl) break;
          const entry = hosted
            ? "wait"
            : nextApplyEntry(formUrl, await page.evaluate(collectApplyEntries, null));
          if (page.url() !== formUrl) break;
          if (entry === null) {
            // A late form can also appear between the form and link queries.
            if (now.genericProblem === "no_form") now = await read(true, true);
            break;
          }
          if (entry === "wait") {
            const remaining = until - Date.now();
            if (remaining <= 0 || polls >= ENTRY_POLLS) break;
            guard();
            await page.waitForTimeout(Math.min(ENTRY_POLL_MS, remaining));
            polls++;
          } else {
            if (hops >= ENTRY_HOPS || seen.has(entry)) break;
            if (hops === 0 && !sameApplyEntry(url, formUrl)) break;
            await reach(entry, true, true);
            formUrl = page.url();
            if (!onEntry(formUrl)) return elsewhere(formUrl);
            seen.add(formUrl);
            hops++;
          }
          if (page.url() !== formUrl) break;
          now = await read(true, true);
        }
        trace.getActiveSpan()?.setAttribute("northstar.apply.entry_hops", hops);
        trace.getActiveSpan()?.setAttribute("northstar.apply.entry_polls", polls);
        if (page.url() !== formUrl || !onEntry(formUrl)) return elsewhere(page.url());
      }
      // Ashby's application tab can finish loading the document before its form fetch finishes.
      // Keep checking only while the application container is missing and the page is the same.
      if (onRequestedPosting) {
        // A caller's own shorter step limit bounds the wait too (tests); the default doesn't.
        const wait =
          options.stepTimeoutMs === undefined
            ? ASHBY_INITIAL_FORM_WAIT_MS
            : Math.min(options.stepTimeoutMs, ASHBY_INITIAL_FORM_WAIT_MS);
        const until = Date.now() + wait;
        while (now.kind === "other" && now.ashbyProblem === "no_application") {
          const remaining = until - Date.now();
          if (remaining <= 0) break;
          guard();
          await page.waitForTimeout(Math.min(ASHBY_RENDER_POLL_MS, remaining));
          guard();
          if (page.url() !== formUrl) break;
          now = await read(true);
        }
      }
      if (
        now.kind === "challenge" &&
        now.state.kind === "challenge" &&
        options.accountPage &&
        (now.state.challenge === "login" || now.state.challenge === "account") &&
        url === page.url() &&
        portalTenant(url)
      ) {
        const portal = await portalSite(guardedPage(options.accountPage, guard), url).entry();
        if (portal === "create" || portal === "login") return { ...now.state, portal };
      }
      if (now.kind === "challenge") return now.state;
      // A same-host navigation during a DOM read can land on another employer's posting.
      if (ashby && (!onRequestedPosting || page.url() !== formUrl)) {
        lastProblem = "other_posting";
        return { kind: "page", url: page.url() };
      }
      if (now.kind === "other") {
        const problem = now.ashbyProblem ?? now.genericProblem;
        if (problem !== undefined) trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, problem);
        lastProblem = problem ?? null;
        return { kind: "page", url: page.url() };
      }
      // Reads while opening are quiet, so the count is set here, once, for the form Paul is shown.
      if (now.undrawn !== undefined)
        trace.getActiveSpan()?.setAttribute(UNDRAWN_FIELDS, now.undrawn);
      approvedPage = formUrl;
      form = {
        index: now.index,
        count: now.count,
        page: now.page,
        getMethod: now.getMethod,
        leverPress: now.leverPress,
      };
      return { kind: "form", url: page.url(), page: now.page };
    },

    // Workday only (ADR-0039 item 2): the apply URL's own tenant must be the account's, so the
    // view can never act on another employer's site. The site's actions then stay on this host.
    async accountSite(input: { applyUrl: string; tenantKey: string }): Promise<AccountSite> {
      guard();
      const accountPage = options.accountPage;
      if (accountPage === undefined) throw new DriverError("the driver has no account view");
      if (portalTenant(input.applyUrl)?.tenantKey === input.tenantKey) {
        await reach(input.applyUrl);
        accountJob = input.applyUrl;
        return portalSite(guardedPage(accountPage, guard), input.applyUrl).site;
      }
      const tenant = accountTenantOf(input.applyUrl);
      if (tenant === null || tenant.tenantKey !== input.tenantKey) {
        throw new DriverError("the apply URL isn't the account's site");
      }
      await reach(input.applyUrl);
      const application = workdayApplication(input.applyUrl);
      if (application) accountJob = input.applyUrl;
      return createWorkdaySite({
        ...(application ? { application: { url: application, navigate: reach } } : {}),
        page: guardedPage(accountPage, guard),
        host,
        tenantLabel: tenant.tenantKey.slice("workday:".length),
      });
    },

    // Oracle Recruiting Cloud only (NS-391 slice 3d): the apply URL's own tenant must be the
    // package's, so its views can never act on another employer's site, and they stay on this host.
    async oracleSite(input: {
      applyUrl: string;
      tenantKey: string;
    }): Promise<OracleSignInSite & OracleSectionSite> {
      guard();
      const oraclePage = options.oraclePage;
      if (oraclePage === undefined) throw new DriverError("the driver has no Oracle view");
      const tenant = oracleTenantOf(input.applyUrl);
      if (tenant === null || tenant.tenantKey !== input.tenantKey) {
        throw new DriverError("the apply URL isn't the package's Oracle site");
      }
      await reach(input.applyUrl);
      return createOracleSite({
        page: guardedOraclePage(oraclePage, guard),
        host,
        postingUrl: input.applyUrl,
      });
    },

    async fillAndSubmit(
      fills: readonly GenericFill[],
      uploads: readonly GenericUpload[],
      beforeClick,
    ) {
      let stage = "open_check";
      let detail = "none";
      const recordPreClickStop = (error: unknown) => {
        const errorClass = error instanceof Error ? error.name : "UnknownError";
        const span = trace.getActiveSpan();
        span?.setAttribute("northstar.apply.pre_click_stage", stage);
        span?.setAttribute("northstar.apply.pre_click_detail", detail);
        console.log(
          JSON.stringify({
            msg: "Generic pre-click stop",
            hostKind: ashby ? "ashby" : "generic",
            stage,
            detail,
            errorClass,
          }),
        );
      };
      let submit: ReturnType<DriverPage["locator"]>;
      let wordsBefore: string;
      // NS-575: which document is about to be pressed (read with the words before the click).
      let pressedDocument: ReturnType<typeof documentOf> = null;
      try {
        guard();
        if (form === null) {
          detail = "no_open_form";
          throw new DriverError("no form is open");
        }
        const opened = form;
        // The box groups this fill sets (NS-493): only these may stop being required.
        const filledGroups = new Set(
          fills
            .filter((f) => f.kind === "checkbox_group" || f.kind === "radio_group")
            .map((f) => f.locator),
        );
        // `filled`: the box groups that may have lost `required` by now. None before anything is
        // typed (precheck_form), so that check stays exact.
        const sameForm = async (
          filled: ReadonlySet<string> = filledGroups,
        ): Promise<GenericPageState | null> => {
          const now = await read();
          if (!onAccountJob()) throw new DriverError("the application page changed");
          if (now.kind === "challenge") return now.state;
          if (now.kind !== "form") {
            detail = now.ashbyProblem ?? "not_a_form";
            throw new DriverError("the form changed since it was opened");
          }
          if (now.index !== opened.index || now.count !== opened.count) {
            detail = "form_index_changed";
            throw new DriverError("the form changed since it was opened");
          }
          // A box group this fill ticked may lose its `required` (the page's own script, NS-493);
          // any other change to the field list is a changed form.
          if (!sameFormAfterFill(opened.page, now.page, filled)) {
            detail = "field_hash_changed";
            throw new DriverError("the form changed since it was opened");
          }
          // Which button is pressed was decided at open (NS-467): a form that turned into Lever's
          // shape, or stopped being it, since then presses nothing.
          if ((now.leverPress === true) !== (opened.leverPress === true)) {
            detail = "submit_shape_changed";
            throw new DriverError("the form changed since it was opened");
          }
          return null;
        };
        stage = "precheck_form";
        detail = "none";
        const before = await sameForm(new Set());
        if (before !== null) {
          form = null;
          return before;
        }
        // From the first value typed, a get form's native submit (a page script can fire one from a
        // click or input handler) would put the answers in the URL: such a navigation is aborted.
        blockQueryNavigation = opened.getMethod;
        stage = "fill_fields";
        leverPlaced = new Set();
        for (const fill of fills) {
          detail = fill.kind;
          await fillOne(opened.index, opened.page, fill);
        }
        for (const upload of uploads) {
          stage = "upload_setup";
          detail = "file";
          const field = opened.page.fields.find((f) => f.locator === upload.locator);
          if (field?.kind !== "file") {
            detail = "missing_file_field";
            throw new DriverError(`the form has no file field ${shown(upload.locator)}`);
          }
          const target = await targetOf(opened.index, upload.locator);
          guard();
          // The file input changes before Ashby finishes attaching the upload to its form.
          // Start listening first so a fast attachment response cannot slip through.
          const attachment = ashby ? options.waitForAshbyAttachment?.(timeout) : undefined;
          // Prevent unhandled rejection if setInputFiles throws before we await attachment.
          attachment?.catch(() => false);
          stage = "upload_set_files";
          await target.setInputFiles([
            {
              name: upload.fileName,
              mimeType:
                MIME[upload.fileName.split(".").pop()?.toLowerCase() ?? ""] ??
                "application/octet-stream",
              buffer: Buffer.from(upload.bytes),
            },
          ]);
          if (attachment) {
            stage = "upload_attachment_wait";
            if (!(await attachment)) {
              detail = "attachment_unconfirmed";
              throw new DriverError("Ashby did not confirm the file attachment");
            }
            guard();
            await page.waitForTimeout(ASHBY_ATTACHMENT_SETTLE_MS);
          }
        }
        // The last checks before the one step that can't be taken back (NS-256): the page's own
        // script may have changed the form or reset a value since it was typed.
        stage = "recheck_form";
        detail = "none";
        const again = await sameForm();
        if (again !== null) {
          form = null;
          return again;
        }
        const readBack = async (): Promise<void> => {
          for (const fill of fills) {
            detail = fill.kind;
            // A Lever place holds the place Lever wrote for the approved one, not the typed words.
            const held = leverPlaced.has(fill.locator)
              ? (await page.evaluate(leverPlaceSettled, {
                  index: opened.index,
                  value: fill.value,
                  forms: leverSpellings(fill.value),
                })) !== null
              : holds(fill, await currentValue(opened.index, fill.locator));
            if (!held) {
              throw new DriverError(`${shown(fill.locator)} doesn't hold its approved value`);
            }
          }
        };
        stage = "readback_values";
        await readBack();
        // An Ashby question found by its path that this fill doesn't answer must be blank (NS-532):
        // a choice the page made by itself would go out under a person's name unseen.
        if (opened.index === NO_FORM) {
          const answered = new Set(fills.map((fill) => fill.locator));
          for (const field of opened.page.fields) {
            const choice = field.kind === "radio_group" || field.kind === "checkbox_group";
            if (!choice || !field.locator.startsWith("path:") || answered.has(field.locator)) {
              continue;
            }
            detail = field.kind;
            const now = await currentValue(opened.index, field.locator);
            // Options that can't all be found again are not known to be blank.
            if (now.count !== field.options?.length) {
              throw new DriverError(`${shown(field.locator)} can't be read back`);
            }
            if (now.chosen.length > 0) {
              throw new DriverError(`${shown(field.locator)} holds a choice nobody approved`);
            }
          }
        }
        if (opened.index === WORKDAY_STEP) {
          for (const file of uploads) {
            if ((await currentValue(opened.index, file.locator)).text !== file.fileName)
              throw new DriverError("the attachment changed");
          }
          for (const answer of [...fills, ...uploads]) {
            const label = opened.page.fields.find((f) => f.locator === answer.locator)?.label;
            if (!label) throw new DriverError("the application label changed");
            reviewValues.push({
              label: label.replace(/[\s*:]+$/, ""),
              value: "value" in answer ? answer.value : answer.fileName,
            });
          }
        }
        // Lever's script sends the form by clicking its hidden submit, so the browser's own check
        // of the form decides first (NS-565): a field it finds not valid would stop the send with
        // nothing to see. Ask it here, and press nothing on a form it refuses.
        if (opened.leverPress) {
          stage = "form_validity";
          detail = "none";
          guard();
          const invalid = invalidKinds(await page.evaluate(readInvalid, opened.index));
          if (invalid === null || invalid.length > 0) {
            detail = invalid === null ? "unread" : `invalid:${invalid.join(",")}`;
            throw new DriverError(
              invalid === null
                ? "the form's own check can't be read"
                : "the form's own check finds a field that isn't valid",
            );
          }
        }
        stage = "submit_button";
        detail = "none";
        submit =
          opened.index === WORKDAY_STEP
            ? page.locator(WORKDAY_NEXT)
            : opened.index === NO_FORM
              ? page.locator(`button.${ASHBY.submit}`)
              : opened.leverPress
                ? page.locator(FORMS).nth(opened.index).locator(LEVER_SUBMIT)
                : page.locator(FORMS).nth(opened.index).locator(SUBMIT_SELECTOR);
        guard();
        const buttons = await submit.count();
        if (buttons !== 1) {
          detail = buttons === 0 ? "submit_count_0" : "submit_count_many";
          throw new DriverError(`the form has ${buttons} submit buttons, not one`);
        }
        // A page that already shows receipt words before the click (an employer's question might
        // quote them) cannot prove submission afterwards, on Ashby or a generic site.
        stage = "words_before";
        guard();
        wordsBefore = shownWords(await page.evaluate(readShownWords, null));
        // NS-575: which document this is, to tell afterwards whether the site answered with a new
        // one. Read here, so every check before the press still runs after it. A page that can't
        // say leaves the answer unread.
        if (hosted && host === LEVER_HOST)
          pressedDocument = documentOf(await page.evaluate(leverDocument, null).catch(() => null));
        stage = "before_click";
        guard();
        await beforeClick?.();
        // A gate check can yield long enough for a script to swap the action
        // on a shared ATS. Recheck the destination even when the URL stayed put.
        if (hosted) {
          stage = "recheck_destination";
          const changed = await sameForm();
          if (changed) {
            form = null;
            return changed;
          }
        }
        // NS-597: in a window a person can type into the form while the checks above run. The
        // values are read once more, last of all, and one that changed presses nothing.
        if (options.visible === true) {
          stage = "readback_before_press";
          guard();
          await readBack();
        }
      } catch (error) {
        recordPreClickStop(error);
        throw error;
      }
      guard();
      const clickedAt = page.url();
      if ((ashby && clickedAt !== approvedPage) || !onAccountJob())
        throw new DriverError("the application page changed");
      if (form?.index === WORKDAY_STEP) {
        const latest = checkedStep(await page.evaluate(workdayStep, null), host);
        if (
          !latest ||
          !form ||
          fieldListSha256(latest) !== fieldListSha256(form.page) ||
          !onAccountJob()
        )
          throw new DriverError("the application changed before continuing");
      }
      const entry = pinned;
      const posts = ashby ? options.observeAshbyPosts?.() : undefined;
      try {
        const latestWorkday = form?.index === WORKDAY_STEP ? form.page : null;
        if (hosted) {
          hostedPress = entry;
          checkAsked = 0;
          sendRefused = 0;
          pressSpan = trace.getActiveSpan();
          pressSpan?.setAttribute("northstar.apply.form_posted", false);
        }
        pinned = null;
        form = null;
        await submit.click();
        if (latestWorkday) {
          // A review is never an entry point. Only submit after a checked
          // continuation, with the approved answers visible and no new inputs.
          for (let i = 0; i < 24; i++) {
            guard();
            await page.waitForTimeout(250);
            if (!onAccountJob()) break;
            const state = await page.evaluate(workdayStep, null);
            if (state?.kind === "fields") {
              const next = checkedStep(state, host);
              if (next && fieldListSha256(next) !== fieldListSha256(latestWorkday)) break;
              continue;
            }
            if (state?.kind !== "review") continue;
            // A common answer such as "No" elsewhere on the review is
            // not evidence that the corresponding question was answered.
            const words = state.words
              .split(/\n+/)
              .map((row) => row.trim().replace(/\s+/g, " "))
              .filter(Boolean);
            if (
              workdaySubmitted ||
              !reviewValues.length ||
              !reviewValues.every(({ label, value }) => {
                const name = label.replace(/\s+/g, " ");
                const answer = value.trim().replace(/\s+/g, " ");
                return (
                  name &&
                  answer &&
                  words.filter(
                    (line, i) =>
                      line === `${name}: ${answer}` ||
                      line === `${name} ${answer}` ||
                      (line.replace(/[\s*:]+$/, "") === name && words[i + 1] === answer),
                  ).length === 1
                );
              })
            )
              return { kind: "page", url: page.url() };
            if (challengeOf(checkCollected(await page.evaluate(collectPage, "facts")).signals))
              break;
            await beforeClick?.();
            const final = await page.evaluate(workdayStep, null);
            guard();
            if (final?.kind !== "review" || final.words !== state.words || !onAccountJob())
              return { kind: "page", url: page.url() };
            wordsBefore = state.words;
            workdaySubmitted = true;
            await page.locator(WORKDAY_NEXT).click();
            break;
          }
        }
        // A hosted form may be sent by the site's own script, well after the press returns: Lever's
        // sends it once its invisible check has answered (NS-529). The page was already quiet, so
        // "networkidle" alone returns at once, and closing then would stop the form from going out.
        // Only watch here, never press: until the page moves on (a refused send moves it to the
        // browser's own error page), a check is shown before the form went out, or the time is spent.
        if (hosted) {
          let until = Date.now() + timeout;
          const deadline = Date.now() + LIVE_CHECK_MS;
          // The check on the page now was already offered: offer again only once it has gone.
          let offered = false;
          // A solved puzzle takes a moment to go (its answer is checked first): time for that.
          let clearBy = 0;
          while (page.url() === clickedAt && Date.now() < until) {
            guard();
            // A read that meets the page leaving fails; the next turn sees the new address.
            const shown = await page
              .evaluate(collectPage, "facts")
              .then((read) => challengeOf(checkCollected(read).signals))
              .catch(() => "unread" as const);
            // Once a puzzle has shown no picture is kept (but for NS-595's one case, checked in
            // `screenshot`): it could show the puzzle.
            if (shown === "captcha") privateVerification = true;
            if (shown === null) offered = false;
            // After the form's one POST left there is only the site's answer to wait for: a check
            // shown then is never offered, and never ends the wait.
            else if (shown !== "unread" && !posted && (!offered || Date.now() >= clearBy)) {
              // A puzzle is a person's (NS-533): they pass it in the app on this same page, and
              // the site's script then sends the form from the one press. Never press again.
              if (
                shown !== "captcha" ||
                offered ||
                !options.verifyChallenge ||
                Date.now() >= deadline
              )
                break;
              offered = true;
              await options
                .verifyChallenge(
                  () => !closed && !stopped && page.url() === clickedAt && Date.now() < deadline,
                  shown,
                  deadline,
                )
                .catch(() => {});
              clearBy = Date.now() + ASHBY_RENDER_WAIT_MS;
              until = Date.now() + Math.min(timeout, AFTER_CHECK_SEND_MS);
              continue;
            }
            await page.waitForTimeout(HOSTED_SEND_POLL_MS);
          }
        }
        // A busy Ashby page can keep making requests throughout the challenge.
        // Start checking for a visible prompt while the user still has time.
        const settleMs =
          workdaySubmitted || (ashby && options.verifyChallenge)
            ? Math.min(timeout, 2000)
            : timeout;
        await page.waitForLoadState("networkidle", { timeout: settleMs }).catch(() => {});
        if (workdaySubmitted) {
          // The SPA can be network-idle before the receipt renders. Only
          // observe here, even if the previous button stays on screen.
          for (let i = 0; i < 24 && onAccountJob(); i++) {
            guard();
            if (
              !(await page.locator(WORKDAY_NEXT).count()) &&
              hasApplicationReceipt(shownWords(await page.evaluate(readShownWords, null)))
            )
              break;
            await page.waitForTimeout(250);
          }
        }
        // An SPA can already be network-idle while its receipt is still rendering.
        if (ashby && !shownText(wordsBefore).includes(ASHBY_CONFIRMATION_WORDS)) {
          let until = Date.now() + ASHBY_RENDER_WAIT_MS;
          const offered = new Set<string>();
          let waitingForClear = false;
          const deadline = Date.now() + LIVE_CHECK_MS;
          while (page.url() === clickedAt) {
            guard();
            const words = shownWords(await page.evaluate(readShownWords, null));
            const kind = options.verifyChallenge
              ? challengeOf(checkCollected(await page.evaluate(collectPage, "facts")).signals)
              : null;
            // The site can render the message before it removes the form. Wait for
            // both, then re-read all the evidence below before the gateway judges it.
            if (
              kind === null &&
              shownText(words).includes(ASHBY_CONFIRMATION_WORDS) &&
              ashbyFormGone(await page.evaluate(ashbyFormsLeft, null))
            )
              break;
            if (waitingForClear && kind === null) {
              waitingForClear = false;
              until = Date.now() + ASHBY_RECEIPT_WAIT_MS;
            }
            // The original press is the only submission. Let the site's callback continue.
            if (options.verifyChallenge) {
              if (
                (kind === "captcha" || kind === "mfa") &&
                !offered.has(kind) &&
                Date.now() < deadline
              ) {
                privateVerification = true;
                offered.add(kind);
                guard();
                await options
                  .verifyChallenge(
                    () => !closed && !stopped && page.url() === clickedAt && Date.now() < deadline,
                    kind,
                    deadline,
                  )
                  .catch(() => {});
                waitingForClear = true;
                until = Date.now() + ASHBY_RENDER_WAIT_MS;
                continue;
              }
            }
            const remaining = until - Date.now();
            if (remaining <= 0) break;
            guard();
            await page.waitForTimeout(Math.min(ASHBY_RENDER_POLL_MS, remaining));
          }
        }
      } finally {
        siteAnswer = (await posts?.finish()) ?? null;
        // For a person at the terminal (NS-553): whether the form's one POST left, nothing else.
        // NS-569: and, when it didn't, whether Lever's check was asked and answered, as fixed
        // values. A diagnostic only: it never decides "sent" and never allows another press.
        if (hosted && host === LEVER_HOST) {
          let answered: boolean | "unread" = "unread";
          // A page that no longer answers must not hold the ending up.
          const soon = async (read: Promise<unknown>): Promise<unknown> => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<typeof LATE>((done) => {
              timer = setTimeout(done, CHECK_READ_MS, LATE);
            });
            const first = await Promise.race([read.catch(() => null), late]);
            clearTimeout(timer);
            return first;
          };
          const at = page.url();
          // Only the page that was pressed is asked: any other page reads as "unread".
          if (!posted && !closed && !stopped && at === clickedAt)
            answered = checkAnswered(await soon(page.evaluate(leverCheckAnswered, null)));
          // NS-575: when the form did go out, how the site answered: where the page ended, and
          // whether it shows a new document since the press, with that document's status. Fixed
          // values only, never an address or page text; they never decide "sent" (ADR-0088).
          const endedOn =
            at === clickedAt ? "form" : entry && hostedReceiptPath(entry, at) ? "receipt" : "other";
          // A read the page holds back (it may still be loading the answer) is "waiting".
          const read =
            posted && !closed && !stopped ? await soon(page.evaluate(leverDocument, null)) : null;
          const now = read === LATE ? "waiting" : documentOf(read);
          const how = posted ? sendAnswer(endedOn, pressedDocument, now) : null;
          // NS-595: the page is the site's answer to the send, not the page that was pressed.
          answeredWithNewPage = how?.answer === "new_page";
          // NS-562: the same readings as one fixed code, for the application's page.
          siteAnswer = leverSiteAnswer({
            posted,
            checkAsked,
            checkAnswered: answered,
            sendRefused,
            how,
          });
          console.log(
            JSON.stringify({
              msg: "Lever post-click form",
              posted,
              checkAsked,
              checkAnswered: answered,
              sendRefused,
              ...how,
            }),
          );
        }
      }
      // After submit the page is reported as it is: a challenge, a later form of the application
      // (ADR-0034 item 6, NS-162), read as `open` reads one and opened for the next press, or
      // another page. The gateway judges whether a shown receipt proves a send.
      guard();
      if (!onHosts([host], page.url())) throw new DriverError("the page left the apply host");
      const after = challengeOf(checkCollected(await page.evaluate(collectPage, "facts")).signals);
      if (after === "captcha") privateVerification = true;
      // A check shown after the form's one POST left says nothing about whether the site took it.
      if (after !== null && !(hosted && posted)) return { kind: "challenge", challenge: after };
      // A script can show a success screen after preventing the POST, or
      // even after a blocked request. A hosted form has exactly one send.
      if (hosted && (!posted || !entry || !hostedReceiptPath(entry, page.url()))) {
        return { kind: "page", url: page.url() };
      }
      // A page that won't read cleanly is just another page here: the press already happened, and
      // Paul checks it, as before this slice. Ashby's application is one page (NS-373's
      // recordings show no second one), so after its press nothing is read as a later form.
      if (ashby) {
        // Ashby confirms in place (the page Paul sent, 2026-12-10): what the page shows now, what
        // it showed before the click, and whether the application's form and its one submit button
        // are both gone, for the gateway's check (isAshbyConfirmation). The URL is read first and
        // last: a page that moved while it was read reports nothing (a handoff).
        const shownAt = page.url();
        guard();
        // After private verification retain only the exact receipt excerpt the page showed.
        const content = privateVerification ? null : await page.content();
        guard();
        const visibleText = shownWords(await page.evaluate(readShownWords, null));
        const html =
          content ??
          visibleText.match(/your\s+application\s+was\s+successfully\s+submitted/i)?.[0] ??
          "";
        guard();
        const left = await page.evaluate(ashbyFormsLeft, null);
        // Checked, not trusted: the page's script runs alongside the reader.
        const formGone = ashbyFormGone(left);
        let visibleInvalid = false;
        if (!formGone && page.url() === shownAt) {
          guard();
          const invalid = await page.evaluate(showAshbyValidation, null).catch(() => null);
          if (typeof invalid === "boolean") {
            visibleInvalid = invalid;
            trace
              .getActiveSpan()
              ?.setAttribute("northstar.apply.ashby_visible_invalid_field", invalid);
          }
        }
        if (page.url() !== shownAt) return { kind: "page", url: page.url() };
        return {
          kind: "page",
          url: shownAt,
          shown: { html, visibleText, wordsBefore, formGone, visibleInvalid },
        };
      }
      if (accountJob && workdayApplication(accountJob) && !workdaySubmitted && !onAccountJob())
        return { kind: "page", url: page.url() };
      const next = await read(true).catch(() => null);
      if (next === null || next.kind !== "form") {
        if (accountJob && workdayApplication(accountJob) && !workdaySubmitted)
          return { kind: "page", url: page.url() };
        const shownAt = page.url();
        // A discovered form can have a different path than the original posting.
        // In-place text there still does not prove a submission.
        if (entry && new URL(clickedAt).pathname === new URL(shownAt).pathname)
          return { kind: "page", url: shownAt };
        guard();
        const content = privateVerification ? null : await page.content();
        guard();
        const visibleText = shownWords(await page.evaluate(readShownWords, null));
        // After a person's check keep only the receipt words, as on Ashby.
        const html = content ?? receiptWords(host, visibleText) ?? "";
        guard();
        const formGone =
          (!workdaySubmitted || !(await page.locator(WORKDAY_NEXT).count())) &&
          (await page.locator(FORMS).count()) === 0 &&
          (await page.locator(host === LEVER_HOST ? LEVER_LEFT : SUBMIT_SELECTOR).count()) === 0;
        if (page.url() !== shownAt) return { kind: "page", url: page.url() };
        return {
          kind: "page",
          url: shownAt,
          shown: {
            html,
            visibleText,
            wordsBefore,
            formGone,
            ...(workdaySubmitted ? { workdaySubmitted: true } : {}),
          },
        };
      }
      if (entry) {
        pinned = entry;
        if (!onEntry(page.url())) return { kind: "page", url: page.url() };
      }
      form = {
        index: next.index,
        count: next.count,
        page: next.page,
        getMethod: next.getMethod,
        leverPress: next.leverPress,
      };
      return { kind: "form", url: page.url(), page: next.page };
    },

    async pageProblem() {
      return lastProblem;
    },

    async siteAnswer() {
      return siteAnswer;
    },

    async screenshot() {
      if (closed) return null;
      // Stop first: no step may act on the page once the picture is asked for.
      stopped = true;
      if (!privateVerification) {
        try {
          return new Uint8Array(await page.screenshot({ fullPage: false, type: "png" }));
        } catch {
          return null;
        }
      }
      // NS-595 (Paul, 2026-12-20): after a person's check no picture is kept, so a puzzle is never
      // saved. One case differs: a hosted Lever form that went out and was answered with a new
      // page that is not the receipt. What the site answered is then the only clue, so that page
      // is kept, but only when it shows no check of any kind and is no receipt, both read before
      // the picture and again after it: a check or a receipt that arrives in between keeps nothing.
      const sent = hostedPress;
      if (host !== LEVER_HOST || !posted || !sent || !answeredWithNewPage) return null;
      const clear = async (): Promise<boolean> => {
        if (closed || hostedReceiptPath(sent, page.url())) return false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<"unread">((done) => {
          timer = setTimeout(done, CHECK_READ_MS, "unread");
        });
        const shown = await Promise.race([
          page
            .evaluate(collectPage, "facts")
            .then((read) => challengeOf(checkCollected(read).signals))
            .catch(() => "unread" as const),
          late,
        ]);
        clearTimeout(timer);
        // A check on the page, or a page that can't be read, is not clear.
        return shown === null && !closed && !hostedReceiptPath(sent, page.url());
      };
      try {
        if (!(await clear())) return null;
        const picture = new Uint8Array(await page.screenshot({ fullPage: false, type: "png" }));
        return (await clear()) ? picture : null;
      } catch {
        return null;
      }
    },

    async close() {
      if (closed) return;
      closed = true;
      await (options.onClose ?? (() => page.close()))();
    },
  };
}
