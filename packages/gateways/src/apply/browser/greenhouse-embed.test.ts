import { existsSync } from "node:fs";
import { greenhouseSelectionId } from "@northstar/domain";
import { type Browser, chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import { createPlaywrightDriver, type DriverPage } from "./driver.js";
import { greenhouseEmbed } from "./greenhouse-embed.js";
import { forwardEmbedPost } from "./launch.js";

const job = "https://boards.greenhouse.io/databricks/jobs/12345";
const form = "https://job-boards.greenhouse.io/embed/job_app?for=databricks&token=12345";
const receipt = form.replace("job_app?", "job_app/confirmation?");
const post = "https://boards.greenhouse.io/embed/databricks/jobs/12345";
const browserPath = [
  process.env.NORTHSTAR_E2E_CHROMIUM,
  "/opt/pw-browsers/chromium",
  chromium.executablePath(),
].find((p): p is string => !!p && existsSync(p));

it("never widens the navigation or write allowlist for the embed", async () => {
  const target = greenhouseEmbed(job);
  if (!target) throw Error("no target");
  const main = {};
  const allow = (url: string, method: string, nav: boolean) =>
    target.allow(
      {
        url: () => url,
        method: () => method,
        isNavigationRequest: () => nav,
        frame: () => main,
        response: async () => ({ status: () => 200 }),
      },
      main,
    );
  expect(allow(post, "POST", false)).toBe(false);
  expect(allow(form, "GET", true)).toBe(true);
  target.arm("Apply");
  expect(allow(post.replace("12345", "55555"), "POST", false)).toBe(false);
  expect(allow(post, "POST", true)).toBe(false);
  expect(allow(post, "POST", false)).toBe(true);
  expect(allow(post, "POST", false)).toBe(false);
  for (const bad of [
    form,
    `${receipt}&name=Test`,
    receipt.replace("12345", "12346"),
    receipt.replace("databricks", "other"),
  ]) {
    expect(allow(bad, "GET", true)).toBe(false);
    expect(await target.confirmed(bad)).toBe(false);
  }
  expect(allow(receipt, "GET", true)).toBe(true);
  expect(await target.confirmed(receipt)).toBe(true);
});

it("allows the verification widget to contact its own provider only from its own frame", () => {
  const target = greenhouseEmbed(job);
  const main = {};
  const provider = "https://www.recaptcha.net/recaptcha/enterprise/";
  const request = (frame: object, destination = provider) => ({
    method: () => "POST",
    frame: () => frame,
    url: () => destination,
    isNavigationRequest: () => false,
  });
  const frame = { url: () => `${provider}anchor` };
  expect(target?.allow(request(frame), main)).toBe(true);
  expect(target?.allow(request(main), main)).toBe(false);
  expect(target?.allow(request({ url: () => form }), main)).toBe(false);
  expect(target?.allow(request(frame, post), main)).toBe(false);
});

it.each([200, 307, 308])(
  "never forwards a redirect after an embedded POST (%d)",
  async (status) => {
    let sent = 0;
    const steps: string[] = [];
    await forwardEmbedPost({
      fetch: async (options: unknown) => {
        sent++;
        expect(options).toMatchObject({ maxRedirects: 0, maxRetries: 0 });
        return {
          status: () => status,
          dispose: async () => {
            steps.push("dispose");
          },
        };
      },
      abort: async () => {
        steps.push("abort");
      },
      fulfill: async () => {
        steps.push("fulfill");
      },
    } as unknown as Parameters<typeof forwardEmbedPost>[0]);
    expect(sent).toBe(1);
    expect(steps).toEqual([status === 200 ? "fulfill" : "abort", "dispose"]);
  },
);
describe.runIf(browserPath || process.env.CI === "true")(
  "the official application embed in Chromium",
  () => {
    let browser: Browser;
    beforeAll(async () => {
      if (!browserPath) throw Error("no Chromium");
      browser = await chromium.launch({
        executablePath: browserPath,
        proxy: { server: "http://127.0.0.1:1" },
      });
    }, 30000);
    afterAll(async () => browser?.close());
    it.each([
      "confirmed",
      "failed",
      "changed",
      "script",
      "stale",
      "wrong-job",
      "reset",
      "target",
      "new-option",
      "new-wording",
      "phone-reset",
      "changed-country",
    ])(
      "checks a %s submit and never leaves the approved job",
      async (mode) => {
        const context = await browser.newContext({ serviceWorkers: "block" });
        const sent: string[] = [];
        try {
          await context.route("**/*", async (route) => {
            const request = route.request();
            if (request.url() === form && request.method() === "GET")
              return route.fulfill({
                contentType: "text/html",
                body: `
 <form method="get"><input id="first_name" type="text" required><input id="resume" type="file">
 <input id="phone" type="tel" required>
 <div class="select__control"><span id="shown"></span><input id="country" role="combobox" aria-controls="menu" required></div>
 <div id="menu" role="listbox"></div>
 <fieldset><legend>Choose *</legend>
 <label><input type="checkbox" description="Choose" name="question_123[]">Option A</label>
 <label><input type="checkbox" description="Choose" name="question_123[]">Option B</label>
 ${mode === "new-option" ? '<label><input type="checkbox" description="Choose" name="question_123[]">Option C</label>' : ""}</fieldset>
 <button type="submit">Apply</button></form>${mode === "stale" ? "Thank you for applying" : ""}
 <script>
 const byId=id=>document.getElementById(id);
 byId("country").onkeyup=()=>{
   const item=document.createElement("div");
   item.setAttribute("role","option");
   item.innerHTML='<span class="iti__flag iti__us"></span>United States +1';
   item.onclick=()=>{
     byId("shown").innerHTML='<span class="select__single-value"><span class="iti__flag iti__us"></span>+1</span>';
     byId("phone").value="";
   };
   byId("menu").replaceChildren(item);
 };
 document.forms[0].onsubmit=event=>{
 event.preventDefault();
 const finish=()=>{ document.body.innerHTML="<h1>Thank you for applying</h1>"; history.pushState(null,"",${JSON.stringify(mode === "wrong-job" ? receipt.replace("12345", "2") : receipt)});};
 ${mode === "script" ? "finish()" : `fetch("${post}",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({first_name:document.getElementById("first_name").value})}).then(finish)`};
 };</script>`,
              });
            if (request.url() === post && request.method() === "POST") {
              sent.push(request.postDataJSON().first_name);
              return route.fulfill({
                status: mode === "failed" ? 422 : 200,
                headers: { "access-control-allow-origin": "*" },
                body: "{}",
              });
            }
            return route.abort();
          });
          const page = await context.newPage();
          const browserDriver = createPlaywrightDriver({
            page: page as unknown as DriverPage,
            hosts: greenhouse.hosts,
            forwardEmbedPost: (route) => route.fallback(),
            stepTimeoutMs: 4000,
          });
          expect(await browserDriver.open(job)).toMatchObject({ kind: "form", url: form });
          const outcome = browserDriver.fillAndSubmit(
            [
              { field: "first_name", value: "Test" },
              { field: "phone", value: "+12025550101" },
              { field: "country", value: "United States" },
              {
                field: "question_123[]",
                value: ["Option B"],
                selectionId: greenhouseSelectionId("question_123[]", "Choose", [
                  "Option A",
                  "Option B",
                ]),
              },
            ],
            [],
            async () => {
              if (mode === "new-wording")
                await page.evaluate("document.querySelector('legend').textContent='Changed'");
              if (mode === "phone-reset")
                await page.evaluate("document.getElementById('phone').value=''");
              if (mode === "changed-country")
                await page.evaluate(
                  "document.querySelector('#shown .iti__flag').className='iti__flag iti__ca'",
                );
              if (mode === "reset")
                await page.evaluate(
                  "document.querySelectorAll('input[type=checkbox]')[1].checked=false",
                );
              if (mode === "target") await page.evaluate("document.forms[0].target='other'");
              if (mode === "changed")
                await page.evaluate("history.replaceState(null,'','?for=other&token=12345')");
            },
          );
          if (mode === "confirmed") {
            const after = await outcome;
            expect(after.kind === "page" && greenhouse.isConfirmation(after)).toBe(true);
          } else
            await expect(outcome).rejects.toThrow(
              /posting changed|receipt|checked options changed|different target|no longer shows/,
            );
          expect(sent).toEqual(["confirmed", "failed", "wrong-job"].includes(mode) ? ["Test"] : []);
        } finally {
          await context.close();
        }
      },
      20000,
    );
  },
);
