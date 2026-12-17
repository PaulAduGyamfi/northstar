import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VaultSecret } from "../../vault/secret.js";
import { createGenericDriver, type GenericDriverOptions } from "../browser/generic-browser.js";
import { isGenericConfirmation } from "../generic-confirmation.js";
import { portalSite } from "./portal-site.js";
import { activationUrl, createWorkdaySite, type WorkdayPage } from "./workday-site.js";

const host = "acme.wd5.myworkdayjobs.com";
const url = `https://${host}/External/job/Town/Engineer_R1/apply`;
const activation = `https://${host}/External/activate/0123456789abcdef/`;
const portal = "https://careers.example.com/jobs/123";
const email = "test@example.com";
const password = new VaultSecret("Example-Password-1!");

it("keeps activation on the approved career site and drops redirects", () => {
  expect(activationUrl(url, `${activation}?redirect=https://example.com`)).toBe(activation);
  for (const bad of [
    activation.replace("External", "Other"),
    activation.replace("acme", "other"),
    url,
    activation.replace("https:", "http:"),
  ])
    expect(activationUrl(url, bad)).toBeNull();
});

const executablePath = [
  process.env.NORTHSTAR_E2E_CHROMIUM,
  "/opt/pw-browsers/chromium",
  chromium.executablePath(),
].find((v): v is string => !!v && existsSync(v));
const signup = `<section data-automation-id="applyFlowPage"><form data-automation-id="signInContent">
<input type="text" data-automation-id="email">
<input type="password" data-automation-id="password">
<input type="password" data-automation-id="verifyPassword">
<div data-automation-id="richText">I agree with the privacy terms.</div>
<label>I consent to the above.<input type="checkbox" style="opacity:0" data-automation-id="createAccountCheckbox"></label>
<div data-automation-id="noCaptchaWrapper"><div><div>
<div role="button" data-automation-id="click_filter" onclick="if(document.querySelector('input:checked')) this.closest('form').outerHTML='Check your email'">Create Account</div>
<button type="submit" aria-hidden="true" data-automation-id="createAccountSubmitButton">Create Account</button>
</div></div></div></form></section>`;
const candidate = `<form method="post" onsubmit="event.preventDefault();this.innerHTML='<input autocomplete=one-time-code><button type=submit>Verify</button>';this.onsubmit=()=>{this.innerHTML='<input type=file><button type=submit>Apply</button>';return false}">
<h1>Create candidate account</h1><input type="email"><input type="password" autocomplete="new-password"><label><input type="checkbox">I agree to the terms</label><button type="submit">Register</button></form>`;
describe.runIf(!!executablePath || process.env.CI === "true")("account entry in Chromium", () => {
  let browser: Browser;
  let context: BrowserContext | undefined;
  let page: Page;
  let view: WorkdayPage;
  beforeAll(async () => {
    // A loopback port bound and closed, so nothing listens there: the browser's proxy. Without
    // one, Chromium takes HTTPS_PROXY from the environment, and its own preconnects and DNS
    // prefetch, which no route sees, could reach the hosts this file names.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
    const deadProxy = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    browser = await chromium.launch({ executablePath, proxy: { server: deadProxy } });
  }, 60000);
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(async () => {
    await context?.close();
    context = await browser.newContext({ serviceWorkers: "block" });
    page = await context.newPage();
    // On the context, so every request of every page in it is answered here, never sent.
    await context.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: "<body></body>" }),
    );
    view = page as unknown as WorkdayPage;
  });
  it("follows Apply Manually, submits the authorized signup, verifies and resumes the same job", async () => {
    await page.goto(url);
    await page.setContent(`<div data-automation-id="applyAdventurePage"><button data-automation-id="applyManually">Apply Manually</button></div>
  <script>document.querySelector("button").onclick=()=>{history.pushState(null,"",location.pathname+"/applyManually");document.body.innerHTML=${JSON.stringify(signup)}}</script>`);
    const visits: string[] = [];
    const site = createWorkdaySite({
      host,
      page: view,
      tenantLabel: "acme",
      application: {
        url,
        navigate: async (target) => {
          visits.push(target);
          await page.goto(target);
          if (target === url)
            await page.setContent(
              '<div data-automation-id="applyFlowPage"><button data-automation-id="bottom-navigation-next-button">Save and Continue</button></div>',
            );
        },
      },
    });
    const notice = await site.openSignUp();
    expect(notice.ok && notice.value.notices[0]?.kind).toBe("terms");
    expect(await site.submitSignUp({ email, password, tick: ["createAccountCheckbox"] })).toEqual({
      ok: true,
      value: "sent",
    });
    expect(
      await site.enterVerification({ kind: "link", secret: { reveal: () => activation } }),
    ).toEqual({ ok: true, value: "done" });
    expect(visits).toEqual([activation, url]);
    expect(await site.signIn({ email, password })).toEqual({ ok: true, value: "signed_in" });
  }, 30000);
  it("returns to sign-in if activation lands back on Create Account", async () => {
    await page.goto(url);
    const login = `<form data-automation-id="signInContent"><input type="email" data-automation-id="email"><input type="password" data-automation-id="password">
    <div role="button" data-automation-id="click_filter" onclick="this.closest('form').outerHTML='<button data-automation-id=bottom-navigation-next-button>Save and Continue</button>'">Sign In</div>
    <button type="submit" aria-hidden="true" data-automation-id="signInSubmitButton">Sign In</button></form>`;
    const site = createWorkdaySite({
      host,
      page: view,
      tenantLabel: "acme",
      application: {
        url,
        navigate: async (target) => {
          await page.goto(target);
          if (target === url)
            await page.setContent(
              signup.replace(
                "</form>",
                '<button type="button" data-automation-id="signInLink">Sign In</button></form>',
              ) +
                `<script>document.querySelector('[data-automation-id=signInLink]').onclick=()=>document.querySelector("form").outerHTML=${JSON.stringify(login)}</script>`,
            );
        },
      },
    });
    expect(
      await site.enterVerification({ kind: "link", secret: { reveal: () => activation } }),
    ).toEqual({ ok: true, value: "done" });
    expect(await site.signIn({ email, password })).toEqual({ ok: true, value: "signed_in" });
  }, 30000);
  it("leaves an actual frame in the Workday verification area to the user", async () => {
    await page.goto(url);
    await page.setContent(signup.replace("<div><div>", "<div><div><iframe></iframe>"));
    const site = createWorkdaySite({
      host,
      page: view,
      tenantLabel: "acme",
      application: { url, navigate: async () => {} },
    });
    expect(await site.openSignUp()).toEqual({ ok: false, challenge: "captcha" });
  });
  it("handles an employer portal with an email code in the same tab", async () => {
    await page.goto(portal);
    await page.setContent(candidate);
    const { site } = portalSite(view, portal);
    expect((await site.openSignUp()).ok).toBe(true);
    expect(await site.submitSignUp({ email, password, tick: ["terms"] })).toEqual({
      ok: true,
      value: "sent",
    });
    expect(
      await site.enterVerification({ kind: "code", secret: { reveal: () => "111111" } }),
    ).toEqual({ ok: true, value: "done" });
    expect(await site.signIn({ email, password })).toEqual({ ok: true, value: "signed_in" });
  });
  it("discovers a login-first signup without pressing anything before approval", async () => {
    await page.goto(portal);
    await page.setContent(`<form method="post"><h2>Candidate sign in</h2><input type="email"><input type="password" autocomplete="current-password"><button type="submit">Sign in</button><button type="button">Create an Account</button></form>
    <script>document.querySelector('button[type=button]').onclick=()=>document.body.innerHTML=${JSON.stringify(candidate)}</script>`);
    const panel = portalSite(view, portal);
    expect(await panel.entry()).toBe("create");
    expect(await panel.view()).toBe("login");
    expect((await panel.site.openSignUp()).ok).toBe(true);
    expect(await panel.view()).toBe("create");
  });
  it("handles a registration button enabled only after consent", async () => {
    await page.goto(portal);
    await page.setContent(
      candidate
        .replace(
          'type="checkbox"',
          'type="checkbox" onchange="this.form.querySelector(\'button\').disabled=!this.checked"',
        )
        .replace(">Register", " disabled>Register"),
    );
    const { site } = portalSite(view, portal);
    expect((await site.openSignUp()).ok).toBe(true);
    expect(await site.submitSignUp({ email, password, tick: ["terms"] })).toEqual({
      ok: true,
      value: "sent",
    });
  });
  it("waits for a signup panel after hydration and asynchronous consent validation, submitting once", async () => {
    await page.goto(portal);
    const delayed = candidate
      .replace(
        'type="checkbox"',
        `type="checkbox" onchange="setTimeout(()=>this.form.querySelector('button').disabled=false, 300)"`,
      )
      .replace(">Register", " disabled>Register");
    await page.setContent(`<script>
      window.pressCount=0;
      document.addEventListener('submit',()=>window.pressCount++,true);
      setTimeout(()=>document.body.innerHTML=${JSON.stringify(delayed)},300);
    </script>`);
    const { site } = portalSite(view, portal);
    expect((await site.openSignUp()).ok).toBe(true);
    expect(await site.submitSignUp({ email, password, tick: ["terms"] })).toEqual({
      ok: true,
      value: "sent",
    });
    expect(await page.evaluate("window.pressCount")).toBe(1);
  }, 15000);
  it("handles a saved login after hydration and asynchronous password validation without a second press", async () => {
    await page.goto(portal);
    const delayed = `<form method="post" onsubmit="event.preventDefault();window.pressCount++;this.innerHTML='<input type=file><button type=submit>Apply</button>'">
    <h2>Candidate sign in</h2>
    <input type="email">
    <input type="password" autocomplete="current-password" oninput="setTimeout(()=>this.form.querySelector('button').disabled=false,300)">
    <button type="submit" disabled>Sign in</button></form>`;
    await page.setContent(`<script>
      window.pressCount=0;
      setTimeout(()=>document.body.innerHTML=${JSON.stringify(delayed)},300)
    </script>`);
    const { site } = portalSite(view, portal);
    expect(await site.signIn({ email, password })).toEqual({ ok: true, value: "signed_in" });
    expect(await page.evaluate("window.pressCount")).toBe(1);
  }, 15000);
  it("stops if asynchronous validation changes consent before enabling registration", async () => {
    await page.goto(portal);
    await page.setContent(
      candidate
        .replace(
          'type="checkbox"',
          `type="checkbox" onchange="setTimeout(()=>{this.parentElement.lastChild.textContent='Subscribe me';this.form.querySelector('button').disabled=false},300)"`,
        )
        .replace(">Register", " disabled>Register"),
    );
    const { site } = portalSite(view, portal);
    expect((await site.openSignUp()).ok).toBe(true);
    expect((await site.submitSignUp({ email, password, tick: ["terms"] })).ok).toBe(false);
    expect(await page.locator("form label").textContent()).toBe("Subscribe me");
    expect(await page.locator("form button").textContent()).toBe("Register");
  }, 15000);
  it.each(["challenge", "other job"])(
    "stops before entering credentials if a portal loads with a %s",
    async (scenario) => {
      await page.goto(portal);
      await page.setContent(`<script>
      window.actions=0;
      for(const event of ["input","submit"]) document.addEventListener(event, ()=>window.actions++,true);
      setTimeout(()=>{
        if(${scenario === "other job"}) history.pushState(null, "", "/jobs/456");
        document.body.innerHTML='<form method="post"><h2>Candidate sign in</h2><input type=email><input type=password autocomplete=current-password><button type=submit>Sign in</button></form>' +
          (${scenario === "challenge"} ? '<div class="h-captcha"></div>' : "");
      },150);
    </script>`);
      const { site } = portalSite(view, portal);
      expect((await site.signIn({ email, password })).ok).toBe(false);
      expect(await page.locator("form").count()).toBe(1);
      expect(await page.evaluate("window.actions")).toBe(0);
    },
    15000,
  );
  it("rejects cross-site posts, unrelated accounts, marketing and ambiguous controls", async () => {
    await page.goto(portal);
    for (const html of [
      candidate.replace("<form", '<form action="https://other.example.com"'),
      candidate.replace("candidate", "shop"),
      candidate.replace("terms", "marketing terms"),
      candidate.replace("<label>", "<input type=text><label>"),
    ]) {
      await page.setContent(html);
      expect((await portalSite(view, portal).site.openSignUp()).ok).toBe(false);
    }
  });
  it.each(["success", "changed", "other job", "no receipt"])(
    "continues from signup through Workday review: %s",
    async (scenario) => {
      let verified = false;
      const first = '<label for="first">Given Name *</label><input required id="first">';
      const second =
        '<label for="resume">Resume *</label><input type="file" required id="resume"><fieldset id="relocate"><legend>Willing to relocate? *</legend><label><input required type="radio" name="move" id="yes">Yes</label><label><input type="radio" name="move" id="no">No</label></fieldset>';
      const button =
        '<button type="button" data-automation-id="bottom-navigation-next-button">Save and Continue</button>';
      const flow = `<section data-automation-id="applyFlowPage">${first}${button}</section>
    <script>
      const root=document.querySelector("section");
      document.body.dataset.submits="0";
      root.onclick=e=>{
        if(e.target.tagName!=="BUTTON") return;
        if(document.querySelector("#first")?.value==="Ada") {
          root.innerHTML=${JSON.stringify(second + button)};
          return;
        }
        if(document.querySelector("#resume")?.files[0]?.name==="Resume.pdf" && document.querySelector("#no").checked) {
          root.innerHTML='<h2>Review</h2><p>Given Name: ${scenario === "changed" ? "Other" : "Ada"}</p><p>Resume: Resume.pdf</p><p>Willing to relocate?</p><p>No</p><p>Welcome Ada</p>${button.replace("Save and Continue", "Submit")}';
          if(${scenario === "other job"}) history.pushState(null,"",location.pathname.replace("_R1","_R2"));
          return;
        }
        document.body.dataset.submits=String(+document.body.dataset.submits+1);
        if(${scenario !== "no receipt"}) setTimeout(()=>root.outerHTML="<p>Thank you for applying</p>",200);
      }
    </script>`;
      await page.context().route("**/*", (r) => {
        if (r.request().url() === activation) verified = true;
        return r.fulfill({ contentType: "text/html", body: verified ? flow : signup });
      });
      const driver = createGenericDriver({
        page: page as unknown as GenericDriverOptions["page"],
        context: page.context() as unknown as GenericDriverOptions["context"],
        host,
        accountPage: view,
        checks: {
          resolvesPublic: async () => true,
          isPublicAddress: () => true,
          prohibited: () => false,
        },
      });
      const site = await driver.accountSite?.({ applyUrl: url, tenantKey: "workday:acme" });
      if (!site) throw new Error("missing account site");
      expect((await site.openSignUp()).ok).toBe(true);
      expect(await site.submitSignUp({ email, password, tick: ["createAccountCheckbox"] })).toEqual(
        { ok: true, value: "sent" },
      );
      expect(
        (await site.enterVerification({ kind: "link", secret: { reveal: () => activation } })).ok,
      ).toBe(true);
      expect(await site.signIn({ email, password })).toEqual({ ok: true, value: "signed_in" });
      expect(await driver.open(url)).toMatchObject({
        kind: "form",
        page: { fields: [{ locator: "first", label: "Given Name *" }] },
      });
      expect(
        await driver.fillAndSubmit(
          [{ locator: "first", kind: "text", value: "Ada", optionIndex: null }],
          [],
        ),
      ).toMatchObject({
        kind: "form",
        page: { fields: [{ kind: "file" }, { kind: "radio_group", options: ["Yes", "No"] }] },
      });
      const outcome = await driver.fillAndSubmit(
        [{ locator: "relocate", kind: "radio_group", value: "No", optionIndex: 1 }],
        [{ locator: "resume", fileName: "Resume.pdf", bytes: new Uint8Array([1]) }],
      );
      expect(isGenericConfirmation(url, outcome)).toBe(scenario === "success");
      expect(await page.locator("body").getAttribute("data-submits")).toBe(
        ["success", "no receipt"].includes(scenario) ? "1" : "0",
      );
      await expect(driver.fillAndSubmit([], [])).rejects.toThrow();
      await driver.close();
    },
    30000,
  );
});
