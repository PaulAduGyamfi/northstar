import { trace } from "@opentelemetry/api";
import type { Fill, FormDriver, FormField, PageState, Upload } from "../driver.js";
import {
  challengeOf,
  checkCollected,
  chooseOptions,
  collectPage,
  comboShows,
  formProblem,
  pickComboOption,
  pickForm,
} from "./collect.js";
import { openPosting } from "./navigation.js";

// Why a form was refused (NS-255), on the gateway's active `apply.submit` span: a fixed code only.
const FORM_PROBLEM = "northstar.apply.form_problem";

// The Playwright form driver (NS-142, APPLY-008): `FormDriver` over one browser page. It only
// reports what it sees (ADR-0003): a CAPTCHA, sign-in, one-time code or account wall comes back
// as a challenge, never solved. It never leaves the adapter's hosts, and once `close()` is
// called no step runs another browser action, so a timed-out submit can't press the button late.

// The members of Playwright's Page, Locator, Route and Request the driver uses. A real Page
// satisfies them (`launch.ts`); tests use a fake.
export interface DriverLocator {
  nth(index: number): DriverLocator;
  locator(selector: string): DriverLocator;
  count(): Promise<number>;
  fill(value: string): Promise<void>;
  selectOption(values: { label: string }[]): Promise<string[]>;
  setInputFiles(files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void>;
  click(): Promise<void>;
}
export interface DriverRoute {
  request(): { method(): string; url(): string; isNavigationRequest(): boolean; frame(): unknown };
  abort(errorCode?: string): Promise<void>;
  fallback(): Promise<void>;
}
export interface DriverPage {
  goto(url: string, options: { waitUntil: "load"; timeout: number }): Promise<unknown>;
  url(): string;
  evaluate<R, Arg>(fn: (arg: Arg) => R, arg: Arg): Promise<R>;
  content(): Promise<string>;
  screenshot(options: { fullPage: boolean; type: "png" }): Promise<Buffer>;
  route(url: string, handler: (route: DriverRoute) => Promise<void>): Promise<unknown>;
  mainFrame(): unknown;
  locator(selector: string): DriverLocator;
  waitForLoadState(state: "networkidle", options: { timeout: number }): Promise<void>;
  // After submit: until the page leaves the form's URL (#794 item 8).
  waitForURL(
    url: (url: URL) => boolean,
    options: { timeout: number; waitUntil: "load" },
  ): Promise<void>;
  on(event: "popup", listener: (popup: { close(): Promise<void> }) => void): unknown;
  close(): Promise<void>;
  // Every action's own limit, so a click waiting on a disabled button can't outlive the step.
  setDefaultTimeout(timeout: number): void;
  // A short pause while a combobox's option list renders (NS-316).
  waitForTimeout(timeout: number): Promise<void>;
}

export type DriverOptions = {
  page: DriverPage;
  // The adapter's own hosts (`AtsAdapter.hosts`): the only ones the page may navigate to.
  hosts: readonly string[];
  // Each browser step's own limit; the gateway also puts its limits around open and submit.
  stepTimeoutMs?: number;
  // What `close()` ends: the page by default; `launchFormDriver` closes its browser too.
  onClose?: () => Promise<void>;
};

// Thrown for anything the driver refuses. Messages name fields and counts, never a value.
export class DriverError extends Error {
  override name = "DriverError";
}

const DEFAULT_STEP_TIMEOUT_MS = 60_000;
// How long after submit the driver waits for the page to leave the form's URL (#794 item 8), at
// most the step's own limit. A form its own script sends (Greenhouse's current board) posts first
// and navigates only once the post answers, while the page is still idle.
const AFTER_SUBMIT_NAVIGATION_MS = 30_000;
// How long a combobox's option list may take to show its options: COMBO_TRIES reads, COMBO_WAIT_MS
// apart (NS-316). A list that never shows them is a DriverError, so nothing is pressed.
const COMBO_TRIES = 10;
const COMBO_WAIT_MS = 200;
// The form's submit control. Exactly one must match, or the driver won't guess which to press.
// The page's forms outside shadow roots, in document order: the same forms, in the same order, as
// `document.forms` in `collectPage` (a CSS `form` selector would also count forms inside shadow
// roots and shift the index onto another form).
const FORMS = "xpath=//form";
const SUBMIT_SELECTOR = 'button[type="submit"], input[type="submit"], button:not([type])';
const TEXT_LIKE = new Set<FormField["type"]>(["text", "email", "tel", "textarea"]);
const MIME: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

// Is this URL on one of the hosts, over https, with no port or credentials? Same rule as the
// gateway's `hostAllowed`, for navigations the gateway never sees (redirects, scripts).
export function onHosts(hosts: readonly string[], url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    hosts.includes(parsed.hostname)
  );
}

// A CSS attribute selector for a form's own field name, or (NS-316) a control's id. A key with a
// control character is refused rather than escaped.
function byAttr(attr: "name" | "id", key: string): string {
  if (/[\p{Cc}]/u.test(key)) throw new DriverError(`a field ${attr} has a control character`);
  return `[${attr}="${key.replace(/["\\]/g, "\\$&")}"]`;
}
const byName = (name: string): string => byAttr("name", name);
// How the driver finds a field: by the attribute the reader found it by, never both.
const selectorOf = (field: FormField): string =>
  field.by === "id" ? byAttr("id", field.name) : byName(field.name);

const mimeOf = (fileName: string): string =>
  MIME[fileName.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

// Whether a URL carries a query string (a get form's native submit puts its fields there).
function hasQuery(url: string): boolean {
  try {
    return new URL(url).search !== "";
  } catch {
    return true;
  }
}

// At most this many characters of the page's shown words are kept (NS-395): a marker needs a
// few words, and a hostile page shouldn't fill memory.
export const MAX_SHOWN_CHARS = 200_000;

// What `readShownWords` reads of a document: its body's `innerText`, if it has a body.
type ShownDocument = { body?: { innerText?: unknown } | null };
// The page's own `document` when `readShownWords` runs in the browser.
declare const document: ShownDocument;

// Read in the page (self-contained: it runs in the browser): the words the browser shows, as
// `innerText` gives them. It leaves out scripts, styles, templates, comments and text CSS doesn't
// render (`display: none`, `hidden`, `visibility: hidden`); text merely made invisible (`opacity: 0`,
// off-screen) still counts, so a marker also needs its page's URL.
// `doc` is only for tests: in the browser it is undefined and `document` is used.
export function readShownWords(_arg?: null, doc?: ShownDocument): unknown {
  const d = doc ?? document;
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered words are the point (NS-395); textContent keeps hidden text.
  const text = d.body?.innerText ?? "";
  // Cut in the page too, so a huge page doesn't cross to Node whole. The literal is
  // MAX_SHOWN_CHARS: this function runs in the browser and can't see Node's constants.
  return typeof text === "string" ? text.slice(0, 200_000) : text;
}

// The page's script runs alongside the reader, so its answer is checked, not trusted: anything
// but a string reads as no words (a missed marker is a handoff, never a false "submitted").
export function shownWords(answer: unknown): string {
  return typeof answer === "string" ? answer.slice(0, MAX_SHOWN_CHARS) : "";
}

export function createPlaywrightDriver(options: DriverOptions): FormDriver {
  const { page, hosts } = options;
  if (hosts.length === 0) throw new DriverError("the driver needs the adapter's hosts");
  const timeout = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  page.setDefaultTimeout(timeout);
  let closed = false;
  // Set by `screenshot` (NS-358): from then on no new action starts, as after close. An action
  // already under way runs on, so the gateway takes no picture after a timeout.
  let stopped = false;
  let routed = false;
  // The form `open` found: its index among the page's forms and its fields by name.
  // `count` is how many forms the page had then, checked again before anything is typed.
  let form: {
    index: number;
    count: number;
    fields: Map<string, FormField>;
    getMethod: boolean;
  } | null = null;
  // Comboboxes filled in this submit, with their labels: checked again just before the click.
  let picked: { field: FormField; label: string }[] = [];
  // From the click on a `method="get"` form, a main-frame navigation with a query string is the
  // browser's native submit putting the answers in the URL: it is aborted (NS-316).
  let blockQueryNavigation = false;

  // Called before every browser action: after close or a screenshot, nothing more happens on the
  // page.
  const guard = (): void => {
    if (closed || stopped) throw new DriverError("the driver was closed");
  };

  // Aborts any main-frame navigation off the hosts. Subresources (scripts, fonts) may come
  // from elsewhere; only the page itself must stay on the ATS.
  async function keepOnHosts(): Promise<void> {
    if (routed) return;
    routed = true;
    page.on("popup", (popup) => {
      void popup.close().catch(() => {});
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame() &&
        (!onHosts(hosts, request.url()) || (blockQueryNavigation && hasQuery(request.url())))
      ) {
        await route.abort("blockedbyclient");
        return;
      }
      await route.fallback();
    });
  }

  // The page as the gateway sees it. `formAllowed` is false after submit: whatever follows is
  // proof material or a challenge, never a form to fill again.
  async function snapshot(formAllowed: boolean): Promise<PageState> {
    guard();
    // `page.route` doesn't see a server's redirect hops, and some navigations (about:blank, an
    // aborted load's error page) never make a request: so check where the page actually is.
    if (!onHosts(hosts, page.url())) throw new DriverError("the page left the adapter's hosts");
    // The page's own script runs alongside the reader, so its answer is checked, not trusted.
    let collected = checkCollected(await page.evaluate(collectPage, null));
    // Some career sites attach the form after load. Only wait before starting
    // a public application, never for a challenge or after a press.
    for (
      let i = 0;
      formAllowed && i < 8 && collected.forms.length === 0 && !challengeOf(collected.signals);
      i++
    ) {
      guard();
      await page.waitForTimeout(250);
      guard();
      if (!onHosts(hosts, page.url())) throw new DriverError("the page left the adapter's hosts");
      collected = checkCollected(await page.evaluate(collectPage, null));
    }
    const challenge = challengeOf(collected.signals);
    if (challenge !== null) return { kind: "challenge", challenge };
    if (formAllowed) {
      const picked = pickForm(collected.forms);
      // A form the driver can't fill or submit safely is no form (NS-255): the gateway hands off
      // with form_changed, before anything is typed or pressed. Only the code goes on the span.
      const facts = picked === null ? undefined : collected.facts[picked.index];
      const problem = facts === undefined ? null : formProblem(facts);
      if (problem !== null) trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, problem);
      if (picked !== null && problem === null) {
        form = {
          index: picked.index,
          count: collected.forms.length,
          fields: new Map(picked.fields.map((f) => [f.name, f])),
          getMethod: facts?.getMethod ?? true,
        };
        return { kind: "form", url: page.url(), fields: picked.fields };
      }
    }
    guard();
    const html = await page.content();
    guard();
    const visibleText = shownWords(await page.evaluate(readShownWords, null));
    guard();
    const screenshot = await page.screenshot({ fullPage: true, type: "png" });
    return {
      kind: "page",
      url: page.url(),
      html,
      visibleText,
      screenshotPng: new Uint8Array(screenshot),
    };
  }

  // The field's one element in the form. Found by id, it must be exactly one (NS-316): an id is
  // meant to be unique, and a page that repeats one gets nothing typed into either.
  async function targetOf(index: number, field: FormField) {
    const target = page.locator(FORMS).nth(index).locator(selectorOf(field));
    if (field.by === "id") {
      guard();
      const n = await target.count();
      if (n !== 1) throw new DriverError(`${field.name} matches ${n} elements, not one`);
    }
    return target;
  }

  // A react-select combobox (NS-316): type the approved label, then click the one option in the
  // combobox's own list whose text is exactly that label, then check the combobox shows it.
  async function pickCombo(index: number, field: FormField, label: string): Promise<void> {
    const target = await targetOf(index, field);
    guard();
    await target.fill(label);
    const arg = { formIndex: index, control: field.name, by: field.by ?? "name", label } as const;
    let exact = -1;
    for (let attempt = 0; attempt < COMBO_TRIES; attempt++) {
      guard();
      exact = await page.evaluate(pickComboOption, arg);
      if (exact >= 1 || exact === -2) break;
      guard();
      await page.waitForTimeout(COMBO_WAIT_MS);
    }
    if (exact === -1) throw new DriverError(`${field.name} showed no options`);
    if (exact === -2) throw new DriverError(`${field.name}'s option isn't a plain list item`);
    if (exact !== 1) {
      throw new DriverError(`${field.name} has ${exact} options matching its value, not one`);
    }
    guard();
    if (!(await page.evaluate(comboShows, arg))) {
      throw new DriverError(`${field.name} doesn't show the picked option`);
    }
    picked.push({ field, label });
  }

  async function fillOne(fill: Fill, index: number, field: FormField): Promise<void> {
    const values = typeof fill.value === "string" ? [fill.value] : [...fill.value];
    if (field.type === "combobox") {
      // One value only: a multi-select combobox isn't handled (NS-316), so it is refused.
      if (typeof fill.value !== "string") throw new DriverError(`${field.name} takes one value`);
      await pickCombo(index, field, fill.value);
      return;
    }
    const target = await targetOf(index, field);
    if (TEXT_LIKE.has(field.type)) {
      if (typeof fill.value !== "string") throw new DriverError(`${field.name} takes one value`);
      guard();
      await target.fill(fill.value);
      return;
    }
    if (field.type === "select" || field.type === "radio" || field.type === "checkbox") {
      const options = field.options ?? [];
      if (field.type !== "checkbox" && values.length !== 1) {
        throw new DriverError(`${field.name} takes one value`);
      }
      if (!values.every((v) => options.includes(v))) {
        throw new DriverError(`a value for ${field.name} isn't one of its options`);
      }
      guard();
      if (field.type === "select") {
        await target.selectOption(values.map((label) => ({ label })));
        return;
      }
      const found = await page.evaluate(chooseOptions, {
        formIndex: index,
        name: field.name,
        labels: values,
      });
      if (found !== values.length) throw new DriverError(`${field.name} lost an option`);
      return;
    }
    // Hidden fields belong to the ATS, and files come only as uploads.
    throw new DriverError(`${field.name} is a ${field.type} field and can't be filled`);
  }

  return {
    async open(url) {
      guard();
      if (!onHosts(hosts, url)) throw new DriverError("the apply URL isn't on the adapter's hosts");
      form = null;
      await keepOnHosts();
      guard();
      await openPosting(page, url, timeout, guard);
      return snapshot(true);
    },

    async fillAndSubmit(fills: readonly Fill[], uploads: readonly Upload[], beforeClick) {
      guard();
      if (form === null) throw new DriverError("no form is open");
      const { index, count, fields, getMethod } = form;
      picked = [];
      guard();
      const forms = await page.locator(FORMS).count();
      if (forms !== count) throw new DriverError(`the page now has ${forms} forms, not ${count}`);
      for (const fill of fills) {
        const field = fields.get(fill.field);
        if (!field) throw new DriverError(`the form has no field ${fill.field}`);
        await fillOne(fill, index, field);
      }
      for (const upload of uploads) {
        const field = fields.get(upload.field);
        if (field?.type !== "file")
          throw new DriverError(`the form has no file field ${upload.field}`);
        const target = await targetOf(index, field);
        guard();
        await target.setInputFiles([
          {
            name: upload.fileName,
            mimeType: mimeOf(upload.fileName),
            buffer: Buffer.from(upload.bytes),
          },
        ]);
      }
      // Record the marker only after filling, then re-read the page after the write in case
      // the site changed it while the database was responding.
      guard();
      const formUrl = page.url();
      await beforeClick?.();
      // The page's own script may have changed the form since `open` (NS-256): read it again just
      // before the one step that can't be taken back, and refuse a challenge, a different number
      // of forms, or a form that now has a problem. Nothing has been pressed yet.
      guard();
      if (!onHosts(hosts, page.url())) throw new DriverError("the page left the adapter's hosts");
      if (page.url() !== formUrl)
        throw new DriverError("the application page changed before submit");
      const again = checkCollected(await page.evaluate(collectPage, null));
      // A challenge is reported as one, like `open` does: the gateway hands it to Paul with its
      // deep link, and it is clear nothing was pressed (a DriverError would read "may have gone").
      const challenge = challengeOf(again.signals);
      if (challenge !== null) {
        form = null;
        return { kind: "challenge", challenge };
      }
      if (again.forms.length !== count) {
        throw new DriverError(`the page now has ${again.forms.length} forms, not ${count}`);
      }
      const nowFacts = again.facts[index];
      const nowProblem = nowFacts === undefined ? "no_submit" : formProblem(nowFacts);
      if (nowProblem !== null) {
        trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, nowProblem);
        throw new DriverError(`the form changed before submit: ${nowProblem}`);
      }
      // A script may have reset a combobox since it was picked (NS-316): each must still show it.
      for (const { field, label } of picked) {
        guard();
        const arg = {
          formIndex: index,
          control: field.name,
          by: field.by ?? "name",
          label,
        } as const;
        if (!(await page.evaluate(comboShows, arg))) {
          throw new DriverError(`${field.name} no longer shows the picked option`);
        }
      }
      const submit = page.locator(FORMS).nth(index).locator(SUBMIT_SELECTOR);
      guard();
      const buttons = await submit.count();
      if (buttons !== 1) throw new DriverError(`the form has ${buttons} submit buttons, not one`);
      // The last check before the one step that can't be taken back.
      guard();
      // A get form's native submit would carry the answers in its URL: from here on, such a
      // navigation is aborted, so only the page's own script can send the form (NS-316).
      blockQueryNavigation = getMethod;
      await submit.click();
      form = null;
      // A form its own script sends navigates only once its post answers, so the page may still
      // be idle right after the click: wait (bounded) for it to leave the form's URL, a new page
      // or a script's own route change, then for the network to go quiet (#794 item 8). A page
      // that stays put, or never goes quiet (beacons, long polls), is still read: the gateway
      // decides from what is there, never from a timeout. Only the wait changed: the markers
      // still need the confirmation page's URL and its words.
      await page
        .waitForURL((url) => url.href !== formUrl, {
          timeout: Math.min(timeout, AFTER_SUBMIT_NAVIGATION_MS),
          waitUntil: "load",
        })
        .catch(() => {});
      await page.waitForLoadState("networkidle", { timeout }).catch(() => {});
      return snapshot(false);
    },

    async screenshot() {
      if (closed) return null;
      // Stop first: no step may act on the page once the picture is asked for.
      stopped = true;
      try {
        return new Uint8Array(await page.screenshot({ fullPage: false, type: "png" }));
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
