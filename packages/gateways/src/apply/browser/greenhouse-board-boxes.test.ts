import { existsSync } from "node:fs";
import { type Browser, chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { greenhouse } from "../adapters/greenhouse.js";
import { createPlaywrightDriver, type DriverPage } from "./driver.js";

// An ordinary Greenhouse board's form page has the same two boxes as the embedded form: the
// phone's country (options carry a flag and a calling code) and the city (a place lookup). Both
// open their list only on a key, and the city's rows are spelled the lookup service's way
// ("Example, OH, USA" for the approved "Example, Ohio, United States"). A synthetic page in that shape, served to a real Chromium; no
// live site is contacted (the dead proxy refuses everything the route doesn't answer).
const job = "https://job-boards.greenhouse.io/globex/jobs/12345";
const receipt = `${job}/confirmation`;
const browserPath = [
  process.env.NORTHSTAR_E2E_CHROMIUM,
  "/opt/pw-browsers/chromium",
  chromium.executablePath(),
].find((p): p is string => !!p && existsSync(p));

const PAGE = `
<form method="post" action="${job}"><input id="first_name" type="text" required>
<input id="phone" type="tel" required>
<div class="select__control"><span id="shown-country"></span><input id="country" role="combobox" aria-controls="menu-country" required></div>
<div id="menu-country" role="listbox"></div>
<div class="select__control"><span id="shown-place"></span><input id="candidate-location" role="combobox" aria-controls="menu-place" aria-required="true"></div>
<div id="menu-place" role="listbox"></div>
<input id="resume" type="file">
<button type="submit">Submit application</button></form>
<script>
const byId=id=>document.getElementById(id);
byId("country").onkeyup=()=>{
  const item=document.createElement("div");
  item.setAttribute("role","option");
  item.innerHTML='<span class="iti__flag iti__us"></span>United States +1';
  item.onclick=()=>{
    byId("shown-country").innerHTML='<span class="select__single-value"><span class="iti__flag iti__us"></span>+1</span>';
  };
  byId("menu-country").replaceChildren(item);
};
byId("candidate-location").onkeyup=()=>{
  // Like the live lookup: a city's name finds places, anything longer finds none.
  if(byId("candidate-location").value.includes(",")) return byId("menu-place").replaceChildren();
  const item=document.createElement("div");
  item.setAttribute("role","option");
  const other=document.createElement("div");
  other.setAttribute("role","option");
  other.textContent="Example Heights, OH, USA";
  item.textContent="Example, OH, USA";
  item.onclick=()=>{
    byId("shown-place").innerHTML='<span class="select__single-value">Example, OH, USA</span>';
    // The picked place shows beside the box, which is emptied; so the box itself isn't
    // \`required\`, or the browser's own check would hold this stand-in's native submit back.
    byId("candidate-location").value="";
  };
  byId("menu-place").replaceChildren(other,item);
};
document.forms[0].onsubmit=event=>{
  event.preventDefault();
  window.sent={country:byId("shown-country").textContent,place:byId("shown-place").textContent,phone:byId("phone").value};
  document.body.innerHTML="<h1>Thank you for applying</h1>";
  history.pushState(null,"",${JSON.stringify(receipt)});
};</script>`;

describe.runIf(browserPath || process.env.CI === "true")(
  "an ordinary Greenhouse board's phone country and city boxes in Chromium",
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

    it("picks the phone's country by its name and the city by the same place's spelling, then submits once", async () => {
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        await context.route("**/*", async (route) => {
          const request = route.request();
          if (request.url() === job && request.method() === "GET")
            return route.fulfill({ contentType: "text/html", body: PAGE });
          return route.abort();
        });
        const page = await context.newPage();
        const driver = createPlaywrightDriver({
          page: page as unknown as DriverPage,
          hosts: greenhouse.hosts,
          stepTimeoutMs: 4000,
        });
        expect(await driver.open(job)).toMatchObject({ kind: "form" });
        const after = await driver.fillAndSubmit(
          [
            { field: "first_name", value: "Test" },
            { field: "phone", value: "+12025550101" },
            { field: "candidate-location", value: "Example, Ohio, United States" },
            { field: "country", value: "United States" },
          ],
          [],
        );
        expect(after.kind === "page" && greenhouse.isConfirmation(after)).toBe(true);
        expect(await page.evaluate("window.sent")).toEqual({
          country: "+1",
          place: "Example, OH, USA",
          phone: "+12025550101",
        });
      } finally {
        await context.close();
      }
    }, 20000);

    // Greenhouse answering the press with its emailed security code (`greenhouse-code.ts`): the
    // step's own markup, drawn by a synthetic page. The code here is made up.
    const CODE_PAGE = `
<form method="post" action="${job}"><input id="first_name" type="text" required>
<div id="step"></div>
<button type="submit">Submit application</button></form>
<script>
window.presses=0;
document.forms[0].onsubmit=event=>{
  event.preventDefault();
  window.presses++;
  const boxes=[...document.querySelectorAll("#email-verification input")];
  if(boxes.length===0){
    document.getElementById("step").innerHTML='<fieldset id="email-verification"><legend>A verification code was sent.</legend>'+
      Array.from({length:8},(_,i)=>'<input id="security-input-'+i+'" type="text" maxlength="1" aria-required="true">').join("")+'</fieldset>';
    return;
  }
  window.sentCode=boxes.map(b=>b.value).join("");
  document.body.innerHTML="<h1>Thank you for applying</h1>";
  history.pushState(null,"",${JSON.stringify(receipt)});
};</script>`;
    const codeRun = async (emailCode: (() => Promise<{ reveal(): string } | null>) | undefined) => {
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        await context.route("**/*", async (route) => {
          const request = route.request();
          if (request.url() === job && request.method() === "GET")
            return route.fulfill({ contentType: "text/html", body: CODE_PAGE });
          return route.abort();
        });
        const page = await context.newPage();
        const driver = createPlaywrightDriver({
          page: page as unknown as DriverPage,
          hosts: greenhouse.hosts,
          // The wait for a page that never leaves the form's address is bounded by this.
          stepTimeoutMs: 1500,
        });
        expect(await driver.open(job)).toMatchObject({ kind: "form" });
        const after = await driver.fillAndSubmit(
          [{ field: "first_name", value: "Test" }],
          [],
          undefined,
          emailCode,
        );
        return {
          confirmed: after.kind === "page" && greenhouse.isConfirmation(after),
          presses: await page.evaluate("window.presses"),
          sentCode: await page.evaluate("window.sentCode ?? null"),
        };
      } finally {
        await context.close();
      }
    };

    it("types the emailed code into the eight boxes and presses the same submit once more", async () => {
      expect(await codeRun(async () => ({ reveal: () => "AB12CD34" }))).toEqual({
        confirmed: true,
        presses: 2,
        sentCode: "AB12CD34",
      });
    }, 30000);

    it.each([
      ["no code came", async () => null],
      ["the code isn't eight letters or digits", async () => ({ reveal: () => "AB12" })],
    ])(
      "leaves the code step untouched and presses nothing more when %s",
      async (_why, emailCode) => {
        expect(await codeRun(emailCode)).toEqual({ confirmed: false, presses: 1, sentCode: null });
      },
      30000,
    );

    it("never touches the code step without the mail port", async () => {
      expect(await codeRun(undefined)).toEqual({ confirmed: false, presses: 1, sentCode: null });
    }, 30000);
  },
);
