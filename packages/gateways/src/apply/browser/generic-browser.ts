import { isIP } from "node:net";
import { fieldListSha256, type GenericFormPage, genericHost } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import type {
  GenericFill,
  GenericFormDriver,
  GenericPageState,
  GenericUpload,
} from "../generic-driver.js";
import {
  challengeOf,
  checkCollected,
  collectPage,
  type DomDocument,
  formProblem,
} from "./collect.js";
import { DriverError, type DriverPage, onHosts } from "./driver.js";
import { checkGenericCollected, collectGenericPage } from "./generic-collect.js";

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
const FORMS = "xpath=//form";
const SUBMIT_SELECTOR = 'button[type="submit"], input[type="submit"], button:not([type])';
const DEFAULT_STEP_TIMEOUT_MS = 60_000;
const MIME: Readonly<Record<string, string>> = { pdf: "application/pdf" };

// The address checks, bound by the worker to `packages/sources`' own rules.
export type AddressChecks = {
  // Whether an IP literal is a public address (`isPublicAddress`).
  isPublicAddress(address: string): boolean;
  // Whether a host name resolves to public addresses only (`safeFetch`'s rule).
  resolvesPublic(host: string): Promise<boolean>;
  // Whether a host is a site whose terms forbid this (`termsFor(...) === "prohibited"`).
  prohibited(host: string): boolean;
};

export type GenericDriverOptions = {
  page: DriverPage;
  // The apply URL's host: the only one the page may navigate to (item 7).
  host: string;
  checks: AddressChecks;
  stepTimeoutMs?: number;
  onClose?: () => Promise<void>;
};

// A request the page may never make: to `localhost` or a name under it, or to an IP literal that
// isn't public. Exported for its tests.
export function blockedRequest(url: string, isPublicAddress: (a: string) => boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  return isIP(host) !== 0 && !isPublicAddress(host);
}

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

// Runs in the page: in a radio or checkbox group, makes exactly the member at `index` checked,
// clicking so the page's own handlers see it. Returns the group's size.
export function genericChoose(
  arg: { formIndex: number; locator: string; index: number },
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
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m) continue;
    const want = i === arg.index;
    if (m.checked !== want && (want || m.getAttribute("type") === "checkbox")) m.click?.();
  }
  return members.length;
}

export function createGenericDriver(options: GenericDriverOptions): GenericFormDriver {
  const { page, host, checks } = options;
  const timeout = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  page.setDefaultTimeout(timeout);
  let closed = false;
  let routed = false;
  let blockQueryNavigation = false;
  // The form `open` read: its index, the page's form count, and the page as read.
  let form: { index: number; count: number; page: GenericFormPage; getMethod: boolean } | null =
    null;

  const guard = (): void => {
    if (closed) throw new DriverError("the driver was closed");
  };

  // Every request the page makes goes through here (item 7).
  async function guardRequests(): Promise<void> {
    if (routed) return;
    routed = true;
    page.on("popup", (popup) => {
      void popup.close().catch(() => {});
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      if (blockedRequest(url, checks.isPublicAddress)) {
        await route.abort("blockedbyclient");
        return;
      }
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        // The page itself stays on the apply host, which must still resolve to public addresses.
        const ok =
          onHosts([host], url) &&
          !(blockQueryNavigation && hasQuery(url)) &&
          (await checks.resolvesPublic(host).catch(() => false));
        if (!ok) {
          await route.abort("blockedbyclient");
          return;
        }
      }
      await route.fallback();
    });
  }

  // Reads the page: a challenge, the approved-shape form, or any other page.
  async function read(): Promise<
    | { kind: "challenge"; state: GenericPageState }
    | { kind: "form"; index: number; count: number; page: GenericFormPage; getMethod: boolean }
    | { kind: "other" }
  > {
    guard();
    if (!onHosts([host], page.url())) throw new DriverError("the page left the apply host");
    const collected = checkCollected(await page.evaluate(collectPage, null));
    const challenge = challengeOf(collected.signals);
    if (challenge !== null) return { kind: "challenge", state: { kind: "challenge", challenge } };
    guard();
    const generic = checkGenericCollected(
      await page.evaluate(collectGenericPage, null),
      page.url(),
    );
    if (!generic.ok) {
      trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, generic.problem);
      return { kind: "other" };
    }
    const facts = collected.facts[generic.formIndex];
    // Both readers walk the page's forms in the same order: a different count means the page
    // changed between them, and nothing is judged on a mix.
    if (facts === undefined || collected.forms.length !== collected.facts.length) {
      throw new DriverError("the page changed while it was read");
    }
    const problem =
      formProblem(facts) ??
      (generic.page.fields.some((f) => f.locator.startsWith("@")) ? "unnamed_fields" : null);
    if (problem !== null) {
      trace.getActiveSpan()?.setAttribute(FORM_PROBLEM, problem);
      return { kind: "other" };
    }
    return {
      kind: "form",
      index: generic.formIndex,
      count: collected.forms.length,
      page: generic.page,
      getMethod: facts.getMethod,
    };
  }

  // The one element a single control's locator finds in its form: by name, else by id.
  async function targetOf(index: number, locator: string) {
    const scope = page.locator(FORMS).nth(index);
    if (/[\p{Cc}"\\]/u.test(locator))
      throw new DriverError("a locator has a character it can't use");
    for (const attr of ["name", "id"]) {
      const target = scope.locator(`[${attr}="${locator}"]`);
      guard();
      const n = await target.count();
      if (n === 1) return target;
      if (n > 1) throw new DriverError(`${locator} matches ${n} elements, not one`);
    }
    throw new DriverError(`${locator} matches no element`);
  }

  async function currentValue(index: number, locator: string): Promise<GenericValue> {
    guard();
    return page.evaluate(genericValueOf, { formIndex: index, locator });
  }

  // Whether a control holds exactly the approved value.
  function holds(fill: GenericFill, now: GenericValue): boolean {
    if (fill.kind === "text" || fill.kind === "textarea") return now.text === fill.value;
    return now.chosen.length === 1 && now.chosen[0] === fill.optionIndex;
  }

  async function fillOne(index: number, approved: GenericFormPage, fill: GenericFill) {
    const field = approved.fields.find((f) => f.locator === fill.locator);
    if (!field || field.kind !== fill.kind)
      throw new DriverError(`the form has no ${fill.kind} ${fill.locator}`);
    if (fill.kind === "text" || fill.kind === "textarea") {
      const target = await targetOf(index, fill.locator);
      guard();
      await target.fill(fill.value);
      return;
    }
    const option = fill.optionIndex === null ? undefined : field.options[fill.optionIndex];
    if (option === undefined) throw new DriverError(`${fill.locator} has no such option`);
    if (fill.kind === "select") {
      const target = await targetOf(index, fill.locator);
      guard();
      await target.selectOption([{ label: option }]);
      return;
    }
    if (fill.kind === "radio_group" || fill.kind === "checkbox_group") {
      guard();
      const size = await page.evaluate(genericChoose, {
        formIndex: index,
        locator: fill.locator,
        index: fill.optionIndex as number,
      });
      if (size !== field.options.length) throw new DriverError(`${fill.locator} changed`);
      return;
    }
    throw new DriverError(`${fill.locator} is a ${fill.kind} field and can't be filled`);
  }

  return {
    async open(url) {
      guard();
      if (genericHost(url) !== host)
        throw new DriverError("the apply URL isn't on the driver's host");
      if (checks.prohibited(host)) throw new DriverError("the apply host is a prohibited site");
      if (!(await checks.resolvesPublic(host).catch(() => false))) {
        throw new DriverError("the apply host doesn't resolve to public addresses only");
      }
      form = null;
      await guardRequests();
      guard();
      await page.goto(url, { waitUntil: "load", timeout });
      const now = await read();
      if (now.kind === "challenge") return now.state;
      if (now.kind === "other") return { kind: "page", url: page.url() };
      form = { index: now.index, count: now.count, page: now.page, getMethod: now.getMethod };
      return { kind: "form", url: page.url(), page: now.page };
    },

    async fillAndSubmit(fills: readonly GenericFill[], uploads: readonly GenericUpload[]) {
      guard();
      if (form === null) throw new DriverError("no form is open");
      const opened = form;
      const sameForm = async (): Promise<GenericPageState | null> => {
        const now = await read();
        if (now.kind === "challenge") return now.state;
        if (
          now.kind !== "form" ||
          now.index !== opened.index ||
          now.count !== opened.count ||
          fieldListSha256(now.page) !== fieldListSha256(opened.page)
        ) {
          throw new DriverError("the form changed since it was opened");
        }
        return null;
      };
      const before = await sameForm();
      if (before !== null) {
        form = null;
        return before;
      }
      for (const fill of fills) await fillOne(opened.index, opened.page, fill);
      for (const upload of uploads) {
        const field = opened.page.fields.find((f) => f.locator === upload.locator);
        if (field?.kind !== "file")
          throw new DriverError(`the form has no file field ${upload.locator}`);
        const target = await targetOf(opened.index, upload.locator);
        guard();
        await target.setInputFiles([
          {
            name: upload.fileName,
            mimeType:
              MIME[upload.fileName.split(".").pop()?.toLowerCase() ?? ""] ??
              "application/octet-stream",
            buffer: Buffer.from(upload.bytes),
          },
        ]);
      }
      // The last checks before the one step that can't be taken back (NS-256): the page's own
      // script may have changed the form or reset a value since it was typed.
      const again = await sameForm();
      if (again !== null) {
        form = null;
        return again;
      }
      for (const fill of fills) {
        if (!holds(fill, await currentValue(opened.index, fill.locator))) {
          throw new DriverError(`${fill.locator} doesn't hold its approved value`);
        }
      }
      const submit = page.locator(FORMS).nth(opened.index).locator(SUBMIT_SELECTOR);
      guard();
      const buttons = await submit.count();
      if (buttons !== 1) throw new DriverError(`the form has ${buttons} submit buttons, not one`);
      guard();
      blockQueryNavigation = opened.getMethod;
      await submit.click();
      form = null;
      await page.waitForLoadState("networkidle", { timeout }).catch(() => {});
      // After submit the page is reported as it is: a challenge, or another page. No
      // confirmation is recognized yet, so the gateway hands every other ending to Paul.
      guard();
      if (!onHosts([host], page.url())) throw new DriverError("the page left the apply host");
      const after = challengeOf(checkCollected(await page.evaluate(collectPage, null)).signals);
      return after === null
        ? { kind: "page", url: page.url() }
        : { kind: "challenge", challenge: after };
    },

    async close() {
      if (closed) return;
      closed = true;
      await (options.onClose ?? (() => page.close()))();
    },
  };
}
