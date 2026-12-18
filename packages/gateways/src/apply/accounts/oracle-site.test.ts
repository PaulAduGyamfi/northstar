import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { codeView, emailView, sectionOne } from "../browser/test/oracle-page.js";
import { createOracleSite, type OraclePage } from "./oracle-site.js";

// Oracle's sign-in pages (NS-391 slice 3b), driven in real Chromium on a synthetic flow built from
// the recording: the email page with its terms notice, the 6-box code page, then section 1. The
// pages are served for a made-up tenant host through the context's route; every other request is
// aborted and the proxy is a closed port, so nothing reaches the network.

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
// Every test here drives real Chromium, so each gets the same budget as the browser's start
// (NS-518). Vitest's 5 s default is too tight for a browser under CI's parallel test files: "never
// chooses between a posting action and a different action" makes 240 browser round trips, since
// the driver searches 30 times (VIEW_TRIES) for one unique action and the test needs the whole
// search to show nothing is pressed. It took 0.8 s quiet, 2.1 s with four copies of this file
// beside a busy loop per CPU, and over 5 s in CI (PR #1296's run).
const TIMEOUT_MS = 60_000;
const HOST = "acme.fa.us2.oraclecloud.com";
const URL_ = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001/apply/email`;
const NOTICE = "By applying you agree to the made-up terms of Acme Example.";
const EMAIL = "paul@example.com";
const code = (digits: string) => ({ reveal: () => digits });

const bodyOf = (html: string): string =>
  html.slice(html.indexOf("<body>") + "<body>".length, html.lastIndexOf("</body>"));

// The flow's own script, as Oracle's app would behave: the link opens the notice, Close hides it,
// the toggle ticks the hidden box, Next swaps in the code page, and the right code swaps in
// section 1. It keeps what was sent on `window` for the test to read.
function flow(emailExtra = "", script = ""): string {
  const dialog =
    `<oj-dialog class="standard-apply-flow-agreement__dialog" role="dialog"><h1>Terms and Conditions</h1>` +
    `<div class="app-dialog__content" style="display:none">${NOTICE}</div>` +
    `<button type="button" class="app-dialog__close" aria-label="Close">x</button>` +
    `<button type="button" class="app-dialog__footer-button">Agree</button></oj-dialog>`;
  const js = `
    const CODE_BODY = ${JSON.stringify(bodyOf(codeView()))};
    const SECTION_BODY = ${JSON.stringify(bodyOf(sectionOne()))};
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (t.closest("#legal-disclaimer-link")) {
        e.preventDefault();
        document.querySelector(".app-dialog__content").style.display = "block";
      } else if (t.closest(".app-dialog__close")) {
        document.querySelector(".app-dialog__content").style.display = "none";
      } else if (t.closest(".app-dialog__footer-button")) {
        window.__agreed = true;
      } else if (t.closest(".apply-flow-input-checkbox__button")) {
        e.preventDefault();
        const box = document.getElementById("legal-disclaimer-checkbox");
        box.checked = !box.checked;
      }
    });
    document.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.querySelector("[name=primary-email]")) {
        window.__sent = f.querySelector("[name=primary-email]").value + "|" +
          document.getElementById("legal-disclaimer-checkbox").checked;
        document.body.innerHTML = CODE_BODY;
      } else if (f.classList.contains("pin-code-verification")) {
        window.__code = [...f.querySelectorAll("input")].map((i) => i.value).join("");
        if (window.__code === "123456") document.body.innerHTML = SECTION_BODY;
      }
    });
    ${script}`;
  return emailView(emailExtra).replace(
    "<body>",
    `<head><script>${js}</script></head><body>${dialog}`,
  );
}

let browser: Browser;
let context: BrowserContext;
let tab: Page;
let served = "";
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the Oracle site: install it first");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
  context = await browser.newContext();
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).host === HOST) {
      await route.fulfill({ status: 200, contentType: "text/html", body: served });
    } else await route.abort();
  });
}, TIMEOUT_MS);
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  if (!RUNS) return;
  await tab?.close();
  tab = await context.newPage();
});

async function open(html: string) {
  served = html;
  await tab.goto(URL_);
  return createOracleSite({ page: tab as unknown as OraclePage, host: HOST });
}
const sent = () => tab.evaluate("window.__sent ?? null");

const SUITE = "createOracleSite on a flow built like the recording";
describe.runIf(RUNS)(SUITE, { timeout: TIMEOUT_MS }, () => {
  it("opens a mirrored posting action exactly once and waits for the email screen", async () => {
    const postingUrl = URL_.replace("/apply/email", "");
    const apply = `<div class="job-details__section-apply-button">
      <button class="apply-now-button apply-now-button--apply-now"
        data-bind="click: click, enable: isEnable, class: buttonStatusClass">
        <span>APPLY NOW</span>
      </button></div>`;
    served = `${apply}<h1>Role</h1>${apply}<script>
      window.presses=0;
      for (const button of document.querySelectorAll("button")) button.onclick=()=>{
        window.presses++;
        history.pushState(null,"",location.pathname+"/apply/email");
        document.body.innerHTML=${JSON.stringify(bodyOf(emailView()))};
      };
    </script>`;
    await tab.goto(postingUrl);
    const site = createOracleSite({ page: tab as unknown as OraclePage, host: HOST, postingUrl });
    expect(await site.view()).toEqual({ ok: true, view: "email" });
    expect(await tab.evaluate("window.presses")).toBe(1);
    expect(await sent()).toBeNull();
  });

  it("never chooses between a posting action and a different action", async () => {
    const postingUrl = URL_.replace("/apply/email", "");
    const apply = `<div class="job-details__section-apply-button">
      <button class="apply-now-button apply-now-button--apply-now"
        data-bind="click: click, enable: isEnable, class: buttonStatusClass">Apply now</button></div>`;
    served = `${apply}${apply.replace("click: click", "click: wrong")}<script>
      window.presses=0;
      document.onclick=()=>window.presses++;
    </script>`;
    await tab.goto(postingUrl);
    const page = {
      url: () => tab.url(),
      locator: tab.locator.bind(tab),
      evaluate: tab.evaluate.bind(tab),
      waitForTimeout: async () => {},
    };
    const site = createOracleSite({ page: page as unknown as OraclePage, host: HOST, postingUrl });
    expect(await site.view()).toEqual({ ok: false, unknown: true });
    expect(await tab.evaluate("window.presses")).toBe(0);
  });

  it("opens an asynchronously rendered Apply Now once, on the approved posting only", async () => {
    const postingUrl = URL_.replace("/apply/email", "");
    served = `<button class="apply-now-button" disabled>Apply Now</button><script>
      const button=document.querySelector("button");
      setTimeout(()=>button.disabled=false,100);
      button.onclick=()=>{
        history.pushState(null,"",location.pathname+"/apply/email");
        document.body.innerHTML=${JSON.stringify(bodyOf(emailView()))};
      };
    </script>`;
    await tab.goto(postingUrl);
    const create = (url: string) =>
      createOracleSite({ page: tab as unknown as OraclePage, host: HOST, postingUrl: url });
    expect(await create(`${postingUrl}2`).view()).toEqual({ ok: false, unknown: true });
    expect(tab.url()).toBe(postingUrl);
    expect(await create(postingUrl).view()).toEqual({ ok: true, view: "email" });
    expect(tab.url()).toBe(URL_);
  });
  it(
    "reads the notice, sends the email with the box ticked, then types the code into section 1",
    async () => {
      const site = await open(flow());
      expect(await site.view()).toEqual({ ok: true, view: "email" });
      expect(await site.readTerms()).toEqual({ ok: true, value: { text: NOTICE, url: URL_ } });
      expect(await site.submitEmail({ email: EMAIL, tickTerms: true })).toEqual({
        ok: true,
        value: "sent",
      });
      expect(await sent()).toBe(`${EMAIL}|true`);
      expect(await site.enterCode(code("123456"))).toEqual({ ok: true, value: "signed_in" });
      expect(await tab.evaluate("window.__code")).toBe("123456");
    },
    TIMEOUT_MS,
  );

  it("closes the notice and never presses its own Agree", async () => {
    const site = await open(flow());
    await site.readTerms();
    expect(await tab.evaluate("window.__agreed ?? false")).toBe(false);
  });

  it("never clicks a terms link that points anywhere but the page itself", async () => {
    const site = await open(
      flow().replace(
        'id="legal-disclaimer-link" href="#"',
        'id="legal-disclaimer-link" href="https://example.com/x"',
      ),
    );
    expect(await site.readTerms()).toEqual({ ok: false, unknown: true });
    expect(await tab.locator(".app-dialog__content").isVisible()).toBe(false);
  });

  it(
    "reads the notice only once its dialog shows it, never words kept hidden before",
    async () => {
      const site = await open(
        flow(
          "",
          `addEventListener("load", () => {
            const c = document.querySelector(".app-dialog__content");
            c.textContent = "Stale words";
            document.getElementById("legal-disclaimer-link").addEventListener("click", () => {
              setTimeout(() => { c.textContent = ${JSON.stringify(NOTICE)}; }, 300);
            });
          });`,
        ),
      );
      expect(await site.readTerms()).toEqual({ ok: true, value: { text: NOTICE, url: URL_ } });
    },
    TIMEOUT_MS,
  );

  it(
    "reads no notice when the link doesn't open its dialog",
    async () => {
      const site = await open(
        // The link is handled (no navigation, no tick) but opens nothing.
        flow().replace(
          'document.querySelector(".app-dialog__content").style.display = "block";',
          "",
        ),
      );
      expect(await site.readTerms()).toEqual({ ok: false, unknown: true });
    },
    TIMEOUT_MS,
  );

  it(
    "answers unknown when the code isn't taken",
    async () => {
      const site = await open(flow());
      await site.readTerms();
      await site.submitEmail({ email: EMAIL, tickTerms: true });
      expect(await site.enterCode(code("654321"))).toEqual({ ok: false, unknown: true });
    },
    TIMEOUT_MS,
  );

  it("types nothing before the notice was read", async () => {
    const site = await open(flow());
    expect(await site.submitEmail({ email: EMAIL, tickTerms: true })).toEqual({
      ok: false,
      unknown: true,
    });
    expect(await tab.locator('input[name="primary-email"]').inputValue()).toBe("");
  });

  it(
    "never presses Next when the page filled its own honeypot",
    async () => {
      const site = await open(
        flow(
          "",
          `addEventListener("load", () => { document.getElementById("honey-pot-1").value = "x"; });`,
        ),
      );
      await site.readTerms();
      expect(await site.submitEmail({ email: EMAIL, tickTerms: true })).toEqual({
        ok: false,
        unknown: true,
      });
      expect(await sent()).toBe(null);
    },
    TIMEOUT_MS,
  );

  it(
    "types no code that isn't exactly six digits",
    async () => {
      const site = await open(flow());
      await site.readTerms();
      await site.submitEmail({ email: EMAIL, tickTerms: true });
      expect(await site.enterCode(code("12345a"))).toEqual({ ok: false, unknown: true });
      const typed = await tab
        .locator("input.pin-code-input__input")
        .evaluateAll((els) => els.map((e) => (e as unknown as { value: string }).value).join(""));
      expect(typed).toBe("");
    },
    TIMEOUT_MS,
  );

  it("hands a visible CAPTCHA to Paul as one", async () => {
    const site = await open(
      flow(`<div class="g-recaptcha" style="width:300px;height:80px"></div>`),
    );
    expect(await site.view()).toEqual({ ok: false, challenge: "captcha" });
  });

  it("refuses to act once the page is off the tenant's host", async () => {
    const site = createOracleSite({
      page: tab as unknown as OraclePage,
      host: "other.fa.us2.oraclecloud.com",
    });
    served = flow();
    await tab.goto(URL_);
    expect(await site.view()).toEqual({ ok: false, unknown: true });
    expect(await site.readTerms()).toEqual({ ok: false, unknown: true });
  });
});
