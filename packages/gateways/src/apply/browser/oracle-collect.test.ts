import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ORACLE_EMAIL_LOCATOR } from "@northstar/domain";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkOracleView,
  collectOracleView,
  ORACLE,
  ORACLE_PHONE_LOCATOR,
} from "./oracle-collect.js";
import { oracleChooseRow, oracleComboOf } from "./oracle-pick.js";
import {
  codeView,
  combo,
  emailView,
  lastSection,
  question,
  sectionOne,
  sectionThree,
  sectionTwo,
} from "./test/oracle-page.js";

// Oracle's view reader and row picker (NS-391 slice 3a), run in real Chromium on synthetic views
// built from the recording's structure, with every request aborted and the proxy a closed port.

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 60_000;
const URL_ =
  "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001/apply/email";

let browser: Browser;
let tab: Page;
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the Oracle reader: install it first");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
  const context = await browser.newContext();
  await context.route("**/*", (route) => route.abort());
  tab = await context.newPage();
}, TIMEOUT_MS);
afterAll(async () => {
  await browser?.close();
});

async function read(html: string): Promise<unknown> {
  await tab.setContent(html);
  return tab.evaluate(`(${collectOracleView.toString()})(null)`);
}
const view = async (html: string) => checkOracleView(await read(html), URL_);

describe.runIf(RUNS)("checkOracleView on views built like the recording", () => {
  it("knows the email step, never counting the hidden honeypot or the cookie banner", async () => {
    expect(await view(emailView())).toEqual({ ok: true, view: "email" });
  });

  it("refuses an email step whose honeypot is shown", async () => {
    expect(await view(emailView("", true))).toEqual({ ok: false, problem: "honeypot_shown" });
  });

  it("refuses an email step with a control the recording doesn't show", async () => {
    expect(await view(emailView(`<input name="newsletter" type="checkbox">`))).toEqual({
      ok: false,
      problem: "unknown_control",
    });
  });

  it("knows the code step only with exactly six boxes and one Verify", async () => {
    expect(await view(codeView())).toEqual({ ok: true, view: "code" });
    expect(await view(codeView(5))).toEqual({ ok: false, problem: "pins" });
    expect(await view(codeView(6, `<button type="submit">Again</button>`))).toEqual({
      ok: false,
      problem: "buttons",
    });
  });

  it("reads section 1's fields by name, the phone by its own locator, and leaves out the import and the shown email", async () => {
    const answer = await view(sectionOne());
    expect(answer.ok && answer.view === "section" && answer.last).toBe(false);
    if (!answer.ok || answer.view !== "section") throw new Error("not a section");
    expect(answer.fields.map((f) => [f.block, f.locator, f.kind, f.required])).toEqual([
      ["file-upload", "attachment-upload", "file", false],
      ["file-upload", "siteLink-1", "text", false],
      ["personal-information-basic", "pills:Title", "pills", false],
      ["personal-information-basic", "firstName", "text", true],
      ["personal-information-basic", "lastName", "text", true],
      ["personal-information-basic", "namInformation15", "text", true],
      ["personal-information-basic", "middleNames", "text", false],
      ["personal-information-basic", "phoneNumber", "combobox", true],
      ["personal-information-basic", ORACLE_PHONE_LOCATOR, "text", false],
      ["personal-information-address-v2", "country", "combobox", true],
      ["personal-information-address-v2", "postalCode", "combobox", true],
      ["personal-information-address-v2", "addressLine1", "suggest", true],
      ["personal-information-address-v2", "addressLine2", "text", false],
    ]);
    expect(answer.fields.find((f) => f.kind === "pills")?.options).toEqual(["Mr.", "Ms."]);
    expect(answer.fields.find((f) => f.locator === ORACLE_PHONE_LOCATOR)?.maxLength).toBe(30);
  });

  it("refuses a section with a block the recording doesn't show", async () => {
    const extra = `<div class="apply-flow-block--mystery"><input name="mystery" type="text"></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_block" });
  });

  it("refuses a section with a nameless text box outside the phone's place", async () => {
    const extra = `<div class="apply-flow-block--file-upload"><input type="text" aria-label="Other"></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses an email step with a second required box hidden behind its label", async () => {
    const extra =
      `<input id="marketing-ok" type="checkbox" required style="display:none">` +
      `<label for="marketing-ok">Send me news</label>`;
    expect(await view(emailView(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses a section with a required text box the page hides", async () => {
    const extra = `<div class="apply-flow-block--file-upload"><input name="secret" type="text" required style="display:none"></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses a section with a text box drawn on screen but marked hidden", async () => {
    const extra = `<div class="apply-flow-block--file-upload"><input name="ghost" type="text" aria-hidden="true"></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("leaves out a box inside a see-through parent: never a field to fill", async () => {
    const extra = `<div class="apply-flow-block--file-upload" style="opacity:0"><input name="clear" type="text"></div>`;
    const answer = await view(sectionOne(extra));
    if (!answer.ok || answer.view !== "section") throw new Error("not a section");
    expect(answer.fields.some((f) => f.locator === "clear")).toBe(false);
  });

  it("refuses a section whose required box sits inside a see-through parent", async () => {
    const extra = `<div class="apply-flow-block--file-upload" style="opacity:0"><input name="clear" type="text" required></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses a section with a shown honeypot, never reading it as a field", async () => {
    const extra = `<div class="apply-flow-block--file-upload"><input name="honey-pot" type="text"></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "honeypot_shown" });
  });

  it("refuses a field with two labels, since a page could hide the first", async () => {
    const extra = `<label for="firstName-39" style="display:none">Social Security Number</label>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses a section with a button of no type, which the browser reads as a submit", async () => {
    const extra = `<div class="apply-flow-block--file-upload"><button>Send</button></div>`;
    expect(await view(sectionOne(extra))).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("refuses a title whose pills the page partly hides", async () => {
    const hidden = sectionOne().replace(
      `class="cx-select-pill-section">Ms.`,
      `class="cx-select-pill-section" style="display:none">Ms.`,
    );
    expect(await view(hidden)).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("reads a named file input hidden behind its button as a file field", async () => {
    const hidden = sectionOne().replace(
      `name="attachment-upload">`,
      `name="attachment-upload" style="display:none">`,
    );
    const answer = await view(hidden);
    if (!answer.ok || answer.view !== "section") throw new Error("not a section");
    expect(answer.fields[0]).toMatchObject({ locator: "attachment-upload", kind: "file" });
  });

  it("knows section 2's saved tiles as a section with no fields", async () => {
    expect(await view(sectionTwo())).toEqual({
      ok: true,
      view: "section",
      last: false,
      blocks: ["tile-profile-items", "skill"],
      fields: [],
      savedItems: 1,
    });
  });

  it("refuses a page with more blocks than the reader takes", async () => {
    const many = Array.from(
      { length: 60 },
      () => `<div class="apply-flow-block--skill"></div>`,
    ).join("");
    expect(await view(sectionTwo().replace("</form>", `${many}</form>`))).toEqual({
      ok: false,
      problem: "too_large",
    });
  });

  it("refuses a question labelled by words the page hides", async () => {
    const hidden = sectionThree().replace(
      `<span id="300000111-1-label">`,
      `<span id="300000111-1-label" style="display:none">`,
    );
    expect(await view(hidden)).toEqual({ ok: false, problem: "unknown_control" });
  });

  it("reads each employer question as Yes/No under its own words", async () => {
    const answer = await view(sectionThree());
    if (!answer.ok || answer.view !== "section") throw new Error("not a section");
    expect(answer.fields).toEqual([
      {
        block: "disqualification-questions",
        locator: "300000111-1",
        kind: "yes_no",
        required: true,
        label: "Are you legally authorized to work in the country of this job?",
        options: ["Yes", "No"],
        maxLength: null,
        filled: false,
      },
      expect.objectContaining({ locator: "300000222-2", kind: "yes_no" }),
    ]);
  });

  it("refuses a question whose answers aren't exactly Yes then No", async () => {
    const odd = question("300000333", 3, "Pick one").replace(">No<", ">Maybe<");
    expect(
      await view(
        sectionThree(`<div class="apply-flow-block--disqualification-questions">${odd}</div>`),
      ),
    ).toEqual({
      ok: false,
      problem: "options",
    });
  });

  it("knows the last section by its one Submit, with the e-signature as a required field", async () => {
    const answer = await view(lastSection());
    if (!answer.ok || answer.view !== "section") throw new Error("not a section");
    expect(answer.last).toBe(true);
    expect(answer.fields.map((f) => [f.locator, f.kind, f.required])).toEqual([
      ["af-checkbox-5", "checkbox", false],
      ["gender", "combobox", true],
      ["fullName", "text", true],
    ]);
  });

  it("refuses a page off an Oracle site, whatever it holds", async () => {
    expect(checkOracleView(await read(emailView()), "https://example.com/apply/email")).toEqual({
      ok: false,
      problem: "not_oracle",
    });
  });
});

describe.runIf(RUNS)("the Oracle combobox row picker", () => {
  const pick = (locator: string, value: string) =>
    tab.evaluate(`(${oracleChooseRow.toString()})(${JSON.stringify({ locator, value })})`);

  it("clicks only the row whose words are exactly the value, never a longer name holding it", async () => {
    await tab.setContent(sectionOne());
    // The page's own handler, as Oracle's script would: a clicked row becomes the input's value.
    await tab.evaluate(`
      for (const row of document.querySelectorAll("[role='row']")) {
        row.addEventListener("click", () => {
          const input = document.querySelector("input[name='country']");
          if (input && row.closest("#country-7-listbox")) input.value = row.textContent;
        });
      }
    `);
    expect(await pick("country", "United States")).toBe(1);
    const combo = await tab.evaluate(
      `(${oracleComboOf.toString()})(${JSON.stringify({ locator: "country" })})`,
    );
    expect(combo).toEqual({
      inputs: 1,
      lists: 1,
      rows: ["United States", "United States Minor Outlying Islands"],
      value: "United States",
    });
  });

  it("clicks nothing when no row or several rows match", async () => {
    await tab.setContent(sectionOne());
    expect(await pick("country", "United")).toBe(0);
    await tab.setContent(
      sectionOne(
        `<div class="apply-flow-block--file-upload">${combo("region2", "State", ["NY", "NY"])}</div>`,
      ),
    );
    expect(await pick("region2", "NY")).toBe(2);
  });

  it("never clicks a hidden row, even one with the exact words", async () => {
    await tab.setContent(
      sectionOne(
        `<div class="apply-flow-block--file-upload">${combo("city", "City", [
          "Springfield",
        ]).replace(`<div role="row">`, `<div role="row" style="display:none">`)}</div>`,
      ),
    );
    expect(await pick("city", "Springfield")).toBe(0);
  });

  it("never matches one cell of a row that says more", async () => {
    await tab.setContent(
      sectionOne(
        `<div class="apply-flow-block--file-upload">${combo("city", "City", [
          "Springfield",
        ]).replace(
          `<span role="gridcell">Springfield</span>`,
          `<span role="gridcell">Springfield</span> <span role="gridcell">Ohio</span>`,
        )}</div>`,
      ),
    );
    expect(await pick("city", "Springfield")).toBe(0);
  });

  it("refuses a list whose id another element shares", async () => {
    await tab.setContent(sectionOne(`<div id="country-7-listbox"></div>`));
    expect(await pick("country", "United States")).toBe(0);
  });

  it("never clicks a row holding a control of its own", async () => {
    await tab.setContent(
      sectionOne(
        `<div class="apply-flow-block--file-upload">${combo("city", "City", [
          "Springfield",
        ]).replace(
          "</span></div>",
          `</span><button type="button" aria-label="More"></button></div>`,
        )}</div>`,
      ),
    );
    expect(await pick("city", "Springfield")).toBe(-1);
  });
});

describe("the package's email step (NS-391 slice 4)", () => {
  it("names the email field as the reader does, so the package's first page is the step it reads", () => {
    expect(ORACLE_EMAIL_LOCATOR).toBe(ORACLE.emailName);
  });
});
