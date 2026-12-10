import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkOracleView, collectOracleView, ORACLE_PHONE_LOCATOR } from "./oracle-collect.js";
import { oracleChooseRow, oracleComboOf } from "./oracle-pick.js";
import {
  codeView,
  combo,
  emailView,
  lastSection,
  question,
  sectionOne,
  sectionThree,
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

  it("refuses a list whose id another element shares", async () => {
    await tab.setContent(sectionOne(`<div id="country-7-listbox"></div>`));
    expect(await pick("country", "United States")).toBe(0);
  });

  it("never clicks a row holding a control of its own", async () => {
    await tab.setContent(
      sectionOne(
        `<div class="apply-flow-block--file-upload">${combo("city", "City", [
          "Springfield",
        ]).replace("</span></div>", `</span><button type="button">More</button></div>`)}</div>`,
      ),
    );
    expect(await pick("city", "Springfield")).toBe(-1);
  });
});
