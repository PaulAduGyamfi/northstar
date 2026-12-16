import type { AccountSite } from "./run.js";
import { noticeKind, type WorkdayPage } from "./workday-site.js";

// A deliberately small contract for employer-hosted candidate portals. No
// guess from password counts, no federated login and no cross-origin form.
type PortalView = "create" | "login" | "code" | "application" | "challenge" | "unknown";
const email = 'form input[type="email"]';
const password = 'form input[type="password"]';
const box = 'form input[type="checkbox"]';
const submit = 'form button[type="submit"]';
const enabledSubmit = `${submit}:enabled:not([aria-disabled=true])`;
const challenge = 'iframe,[data-sitekey],.g-recaptcha,.h-captcha,[role="dialog"]';
const code = 'form input[autocomplete="one-time-code"]';
const unknown = { ok: false, unknown: true } as const;

export function portalSite(page: WorkdayPage, url: string) {
  const { host } = new URL(url);
  const onPage = () => page.url() === url;
  const one = async (selector: string) => onPage() && (await page.locator(selector).count()) === 1;
  const view = async (ticked = false): Promise<PortalView> => {
    if (!onPage()) return "unknown";
    if (await page.locator(challenge).count()) return "challenge";
    if (
      !(await one("form")) ||
      !(await one('form:visible[method="post" i]:not([target])')) ||
      (await page
        .locator("[form],[formaction],[formtarget],[formmethod],form [contenteditable]")
        .count())
    )
      return "unknown";
    const local = await page.locator("form").evaluate((root) => {
      const form = root as unknown as {
        action: string;
        ownerDocument: { location: { origin: string } };
      };
      return new URL(form.action).origin === form.ownerDocument.location.origin;
    });
    if (!local || !(await one(submit)) || !(await one(`${submit}:visible`))) return "unknown";
    // biome-ignore lint/performance/useDomNodeTextContent: rendered action only.
    const action = (await page.locator(submit).innerText()).trim();
    const passwords = await page.locator(password).count();
    if (
      !passwords &&
      (await one('form input[type="file"]')) &&
      /^(submit application|apply|continue|next)$/i.test(action)
    )
      return "application";
    if (
      !passwords &&
      (await one(`${code}:visible`)) &&
      /^(verify|verify email|confirm code)$/i.test(action)
    )
      return "code";
    if (
      !(await one(email)) ||
      !(await one(`${email}:visible`)) ||
      !(await one("form :is(h1,h2,legend):visible"))
    )
      return "unknown";
    // biome-ignore lint/performance/useDomNodeTextContent: never infer account intent from hidden text.
    const heading = await page.locator("form :is(h1,h2,legend):visible").innerText();
    if (!/\b(candidate|applicant|job application|to apply)\b/i.test(heading)) return "unknown";
    if (
      await page
        .locator(
          "form input:not([type=email],[type=password],[type=checkbox],[type=hidden]),form select,form textarea",
        )
        .count()
    )
      return "unknown";
    if ((await page.locator("form input:checked").count()) !== (ticked ? 1 : 0)) return "unknown";
    const boxes = await page.locator(box).count();
    if (boxes > 1 || (boxes && !(await one("form label:has(input[type=checkbox]):visible"))))
      return "unknown";
    if (
      passwords === 1 &&
      !boxes &&
      (await one(`${password}[autocomplete="current-password"]:visible`)) &&
      /^(log in|sign in)$/i.test(action)
    )
      return "login";
    if (
      (passwords === 1 || passwords === 2) &&
      (await page.locator(`${password}[autocomplete="new-password"]:visible`).count()) ===
        passwords &&
      /^(create (?:candidate )?account|register|sign up)$/i.test(action)
    )
      return "create";
    return "unknown";
  };
  // A fresh, approved visit can finish loading before the portal has rendered
  // any controls. Wait only for the initial panel. A challenge or an unrelated
  // form must be evaluated immediately, never waited out.
  const initialView = async () => {
    for (let i = 0; i < 20 && onPage(); i++) {
      if (await page.locator(`${challenge},form :is(button,input,select,textarea)`).count()) break;
      await page.waitForTimeout(200);
    }
    return view();
  };
  // A portal can validate the password or consent asynchronously. Only poll
  // the original panel. The caller rechecks every value before a single click.
  const waitForEnabled = async (mode: "login" | "create", ticked: boolean) => {
    for (let i = 0; i < 12 && onPage(); i++) {
      if (await one(enabledSubmit)) return true;
      if ((await view(ticked)) !== mode) return false;
      await page.waitForTimeout(200);
    }
    return one(enabledSubmit);
  };
  let notice: string | null = null;
  const terms = async () =>
    // biome-ignore lint/performance/useDomNodeTextContent: visible checkbox label only.
    (await page.locator("form label:has(input[type=checkbox])").innerText()).trim();
  const send = async (
    mode: "create" | "login",
    address: string,
    secret: () => string,
    tick: boolean,
  ) => {
    if ((await view()) !== mode) return "unknown";
    if (mode === "create" && ((await one(box)) ? await terms() : null) !== notice) return "unknown";
    await page.locator(email).fill(address);
    const n = await page.locator(password).count();
    for (let i = 0; i < n; i++) {
      if ((await view()) !== mode) return "unknown";
      await page.locator(password).nth(i).fill(secret());
    }
    if ((await view()) !== mode || (await page.locator(email).inputValue()) !== address)
      return "unknown";
    if (tick) {
      if (!notice || (await terms()) !== notice) return "unknown";
      await page.locator(box).check();
      if (!(await page.locator(box).isChecked()) || (await terms()) !== notice) return "unknown";
    }
    if (
      !(await waitForEnabled(mode, tick)) ||
      !onPage() ||
      (await view(tick)) !== mode ||
      (mode === "create" &&
        (tick !== (notice !== null) || ((await one(box)) ? await terms() : null) !== notice)) ||
      (await page.locator(email).inputValue()) !== address ||
      (await page.locator(password).count()) !== n
    )
      return "unknown";
    for (let i = 0; i < n; i++) {
      if (!onPage() || (await page.locator(password).nth(i).inputValue()) !== secret())
        return "unknown";
    }
    if (!(await one(enabledSubmit)) || !onPage()) return "unknown";
    await page.locator(submit).click();
    return waitForChange(mode);
  };
  const waitForChange = async (before: PortalView) => {
    for (let i = 0; i < 40 && onPage(); i++) {
      await page.waitForTimeout(250);
      const next = await view().catch(() => "unknown" as const);
      if (next !== before && next !== "unknown") return next;
    }
    return "unknown";
  };
  // A login-first portal can offer registration in the same panel. Discovery
  // is read-only. Only the approved account step can switch panels.
  const opener = async (target: "login" | "create") => {
    const selector = 'form button[type="button"]:visible:enabled:not([aria-disabled=true])';
    if (!(await one(selector))) return null;
    const button = page.locator(selector);
    // biome-ignore lint/performance/useDomNodeTextContent: match the rendered action.
    const words = (await button.innerText()).trim();
    const match =
      target === "create"
        ? /^(create (?:an? |candidate )?account|register|sign up)$/i
        : /^(sign in|log in)$/i;
    return match.test(words) ? button : null;
  };
  const entry = async () => {
    const current = await view();
    return current === "login" && (await opener("create")) ? "create" : current;
  };
  const show = async (target: "create" | "login", current: PortalView) => {
    if (current === target) return true;
    if (current !== "create" && current !== "login") return false;
    const button = await opener(target);
    if (!button || !onPage()) return false;
    await button.click();
    return (await waitForChange(current)) === target;
  };
  const site: AccountSite = {
    confirmSession: true,
    senderDomains: [host],
    linkHosts: [],
    tenantLabel: host.slice(0, 64),
    ats: "candidate portal",
    async openSignUp() {
      if (!(await show("create", await initialView()))) return unknown;
      notice = (await one(box)) ? await terms() : null;
      if (notice !== null && (!notice || noticeKind(notice) !== "terms")) return unknown;
      return {
        ok: true,
        value: {
          notices: notice
            ? [{ id: "terms", text: notice, url, kind: "terms", required: true, tickAllowed: true }]
            : [],
        },
      };
    },
    async submitSignUp({ email, password, tick }) {
      const next = await send("create", email, () => password.reveal(), tick.includes("terms"));
      if (next === "application") return { ok: true, value: "signed_in" };
      return next === "code" ? { ok: true, value: "sent" } : unknown;
    },
    async signIn({ email, password }) {
      const current = await initialView();
      if (current === "application") return { ok: true, value: "signed_in" };
      if (!(await show("login", current))) return unknown;
      const next = await send("login", email, () => password.reveal(), false);
      if (next === "application") return { ok: true, value: "signed_in" };
      return next === "code" ? { ok: true, value: "verify" } : unknown;
    },
    async enterVerification({ kind, secret }) {
      if (kind !== "code" || (await view()) !== "code" || !/^\d{4,8}$/.test(secret.reveal()))
        return unknown;
      await page.locator(code).fill(secret.reveal());
      if (
        (await view()) !== "code" ||
        (await page.locator(code).inputValue()) !== secret.reveal() ||
        !(await one(enabledSubmit))
      )
        return unknown;
      await page.locator(submit).click();
      const next = await waitForChange("code");
      return next === "application" || next === "login" ? { ok: true, value: "done" } : unknown;
    },
    requestReset: async () => unknown,
    finishReset: async () => unknown,
    resend: async () => unknown,
  };
  return { site, view, entry };
}
