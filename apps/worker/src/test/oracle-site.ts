import type { GenericBrowserLauncher } from "@northstar/gateways";
import { chromium } from "playwright-core";

// A synthetic Oracle Recruiting Cloud apply flow for the worker's Oracle end-to-end test (NS-391):
// the email step with its terms notice, the six-box code step, then the sections, Submit last.
// The markup copies the 2026-12-10 recording's structure (`specs/NS-391/recorded-oracle.md`, and
// the gateway's own fixtures in `packages/gateways/src/apply/browser/test/oracle-page.ts`):
// Oracle's classes, names and markers, with made-up labels, question ids and values. Section 1 is
// the full recorded one: title pills, the names with the required "Preferred Full Name" (filled
// from the signature), the phone's country code box and a phone box that reformats what is typed,
// and the address boxes, whose rows set a box only when clicked, the country adding the city and
// state boxes. Only the last section is reduced (no diversity block). Test code only (excluded
// from the build).

export const ORACLE_HOST = "examplecorp.fa.us2.oraclecloud.com";
export const ORACLE_POSTING = `https://${ORACLE_HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
// The code the fake verification port hands back, and the only one the stub takes.
export const ORACLE_CODE = "111111";
const NOTICE = "By applying you agree to the made-up terms of Example Corp.";

// Open on every recorded view, a second role="dialog" beside the notice's. On the real page it can
// cover the buttons, which is why the site presses Enter; this short page doesn't model covering.
const COOKIE_BANNER =
  `<div role="dialog" aria-label="Cookie Consent Message" class="orc-cookie-banner">` +
  `<button type="button">Accept All</button><button type="button">Reject All</button></div>`;
// The real page loads Oracle's own code from another host; here one stylesheet stands in for
// it, and the route must abort it.
export const OFF_HOST_ASSET = "static.oracle.com/cdn/example.css";

const block = (kind: string, inner: string) =>
  `<div class="apply-flow-block apply-flow-block--${kind}">${inner}</div>`;
const input = (name: string, label: string, n: number) =>
  `<label class="input-row__label input-row__label--required" for="${name}-${n}">${label}</label>` +
  `<input id="${name}-${n}" name="${name}" type="text" aria-required="true">`;
const question = (qid: string, n: number, text: string) =>
  `<div role="radiogroup" class="input-row input-row--radiogroup" aria-labelledby="${qid}-${n}-label">` +
  `<span id="${qid}-${n}-label">${text}</span>` +
  `<input type="radio" id="${qid}-${n}-yes" name="${qid}-${n}" value="Y" required style="display:none">` +
  `<label class="apply-flow-input-radio" for="${qid}-${n}-yes">Yes</label>` +
  `<input type="radio" id="${qid}-${n}-no" name="${qid}-${n}" value="N" required style="display:none">` +
  `<label class="apply-flow-input-radio" for="${qid}-${n}-no">No</label></div>`;
const next =
  `<button type="button" class="apply-flow-pagination__button">Back</button>` +
  `<button type="button" class="apply-flow-pagination__button" data-qa="applyFlowPaginationNextButton">Next</button>`;
const submit =
  `<button type="button" class="apply-flow-pagination__button">Back</button>` +
  `<button type="button" class="apply-flow-pagination__submit-button">Submit</button>`;
const form = (inner: string) => `<form class="apply-flow__content-form">${inner}</form>`;

const EMAIL_VIEW =
  `<form data-bind="submit: next">` +
  `<label class="input-row__label input-row__label--required" for="primary-email-0">Email Address</label>` +
  `<input id="primary-email-0" name="primary-email" type="email" autocomplete="email" aria-required="true">` +
  `<label for="honey-pot-1">honeypot</label>` +
  `<input id="honey-pot-1" name="honey-pot" type="text" tabindex="-1" aria-hidden="true">` +
  `<input id="legal-disclaimer-checkbox" type="checkbox" required class="input-row__hidden-control" style="display:none">` +
  `<label for="legal-disclaimer-checkbox"><span class="apply-flow-input-checkbox__button" style="display:inline-block;width:16px;height:16px"></span>` +
  `I agree with the <a id="legal-disclaimer-link" href="#">terms and conditions</a></label>` +
  `<button type="button" class="apply-flow-pagination__button" data-qa="emailVerificationCancelButton">Cancel</button>` +
  `<button type="submit" class="apply-flow-pagination__button" aria-label="Next">Next</button>` +
  `</form>`;
const DIALOG =
  `<oj-dialog class="standard-apply-flow-agreement__dialog" role="dialog"><h1>Terms and Conditions</h1>` +
  `<div class="app-dialog__content" style="display:none">${NOTICE}</div>` +
  `<button type="button" class="app-dialog__close" aria-label="Close">x</button>` +
  `<button type="button" class="app-dialog__footer-button">Agree</button></oj-dialog>`;
const CODE_VIEW = `<form class="pin-code-verification">${Array.from(
  { length: 6 },
  (_, i) =>
    `<input class="pin-code-input__input" type="text" maxlength="1" aria-label="Digit ${i + 1}">`,
).join("")}<button type="submit">Verify</button></form>`;

// The sections a walk can show, built from the recorded blocks.
// A recorded combobox: a `cx-select-input` box and the grid of rows its `aria-controls` names.
const combo = (name: string, label: string, rows: string[]) =>
  `<label class="input-row__label input-row__label--required" for="${name}-7">${label}</label>` +
  `<input id="${name}-7" name="${name}" role="combobox" class="cx-select-input" aria-haspopup="grid" ` +
  `aria-controls="${name}-7-listbox" aria-required="true">` +
  `<button type="button" id="${name}-7-reset-button">x</button><button type="button" id="${name}-7-toggle-button">v</button>` +
  `<div class="cx-select__list" id="${name}-7-listbox" role="grid">${rows
    .map((r) => `<div role="row"><span role="gridcell">${r}</span></div>`)
    .join("")}</div>`;
// The recorded section 1 as the gateway's own fixture has it: the profile import and an optional
// file and link, the title pills, the names with the required "Preferred Full Name", the disabled
// email, the phone's country code and the nameless phone box (which reformats what is typed), then
// the address: country, ZIP, Address Line 1 (typed, its off-site suggestions left alone) and 2.
// Picking the country adds the city and state boxes, as the recording shows (the page's script).
const SECTION_ONE = form(
  block(
    "profile-import",
    `<button type="button">Resume</button><input type="file" class="apply-flow-profile-import-awli__file-upload">`,
  ) +
    block(
      "file-upload",
      `<label for="attachment-upload-3">Cover Letter</label><input type="file" id="attachment-upload-3" name="attachment-upload">` +
        `<label class="input-row__label" for="siteLink-1-39">Link 1</label><input id="siteLink-1-39" name="siteLink-1" type="url">`,
    ) +
    block(
      "personal-information-basic",
      `<ul role="radiogroup" aria-label="Title"><li><button type="button" role="radio" class="cx-select-pill-section">Mr.</button></li>` +
        `<li><button type="button" role="radio" class="cx-select-pill-section">Ms.</button></li></ul>` +
        input("firstName", "First Name", 39) +
        input("lastName", "Last Name", 40) +
        input("namInformation15", "Preferred Full Name", 42) +
        `<label class="input-row__label" for="middleNames-43">Middle Name</label><input id="middleNames-43" name="middleNames" type="text">` +
        `<label for="email-44">Email</label><input id="email-44" name="email" type="email" disabled>` +
        `<button type="button">Edit</button>` +
        combo("phoneNumber", "Country Code", ["+1 United States", "+44 United Kingdom"]) +
        `<input type="tel" aria-label="Phone Number" maxlength="30">`,
    ) +
    block(
      "personal-information-address-v2",
      combo("country", "Country", ["United States", "United States Minor Outlying Islands"]) +
        combo("postalCode", "ZIP Code", ["10001", "10002"]) +
        `<label class="input-row__label input-row__label--required" for="addressLine1-8">Address Line 1</label>` +
        `<input id="addressLine1-8" name="addressLine1" role="combobox" class="cx-select-input cx-select-input--auto-suggest" aria-controls="addressLine1-8-listbox" aria-required="true">` +
        `<label class="input-row__label" for="addressLine2-9">Address Line 2</label><input id="addressLine2-9" name="addressLine2" type="text">`,
    ) +
    next,
);
// The boxes the country adds: the city for the ZIP (three rows, as recorded) and the state by its
// postal code.
const COUNTRY_ADDS =
  combo("city", "City", ["Springfield", "Springfield Gardens", "Shelbyville"]) +
  combo("region2", "State", ["NY", "NJ"]);
const EMPTY_TILES = form(
  block(
    "tile-profile-items",
    `<h3>Education</h3><button type="button" data-qa="add1">Add Education</button>`,
  ) + next,
);
// A returning applicant's saved item: Paul's "yes" of 2026-12-10, it passes untouched.
const SAVED_TILES = form(
  block(
    "tile-profile-items",
    `<h3>Education</h3><div class="tile">Example University</div>` +
      `<button type="button" aria-label="Edit">e</button><button type="button" aria-label="Delete">d</button>` +
      `<button type="button" data-qa="add1">Add Education</button>`,
  ) + next,
);
// An employer question in a setting's known wording: answered only once Paul ticks the setting.
export const QUESTION_ID = "300000999-1";
const QUESTION = form(
  block("disqualification-questions", question("300000999", 1, "Are you 18 years or older?")) +
    next,
);
const SIGNATURE = form(
  block("apply-flow-e-signature", `<p>I attest that…</p>${input("fullName", "Full Name", 41)}`) +
    submit,
);

export type OracleWalk = "confirmed" | "plain" | "question" | "saved";
const WALKS: Record<OracleWalk, string[]> = {
  confirmed: [SECTION_ONE, EMPTY_TILES, SIGNATURE],
  plain: [SECTION_ONE, EMPTY_TILES, SIGNATURE],
  question: [SECTION_ONE, EMPTY_TILES, QUESTION, SIGNATURE],
  saved: [SECTION_ONE, SAVED_TILES, SIGNATURE],
};

// The whole flow as one page, behaving as Oracle's app does: the link opens the notice, the toggle
// ticks the hidden box, the email's Next shows the code step, the right code shows the first
// section, each Next the following one, and Submit posts every value typed on the way to the
// site (which the stub counts and keeps).
export function oraclePage(walk: OracleWalk): string {
  const js = `
    const CODE = ${JSON.stringify(CODE_VIEW)};
    const SECTIONS = ${JSON.stringify(WALKS[walk])};
    const ADDS = ${JSON.stringify(COUNTRY_ADDS)};
    let at = 0;
    const sent = {};
    // What each view held when it was left: named boxes by name, the nameless phone as "phone".
    const keep = (root) => {
      for (const i of root.querySelectorAll("input[name]")) {
        if (i.type === "radio") { if (i.checked) sent[i.name] = i.value; }
        else if (i.type !== "file") sent[i.name] = i.value;
      }
      const tel = root.querySelector("input[type=tel]");
      if (tel) sent.phone = tel.value;
    };
    // The exact format wasn't recorded, only that it changes what was typed: digits regrouped.
    document.addEventListener("input", (e) => {
      const t = e.target;
      // A combobox's list shows only the rows starting with what is typed.
      if (t.getAttribute("role") === "combobox" && t.getAttribute("aria-haspopup") === "grid") {
        const list = document.getElementById(t.getAttribute("aria-controls"));
        for (const row of list.querySelectorAll('[role="row"]')) {
          if (row.innerText.startsWith(t.value)) row.removeAttribute("hidden");
          else row.setAttribute("hidden", "");
        }
      }
      if (t.type !== "tel") return;
      const d = t.value.replace(/\\D/g, "");
      t.value = d.length > 3 ? "(" + d.slice(0, 3) + ") " + d.slice(3) : d;
    });
    document.addEventListener("click", (e) => {
      const t = e.target;
      // A clicked row sets its box; the country adds the city and state boxes.
      const row = t.closest('[role="row"]');
      if (row) {
        const list = row.closest('[role="grid"]');
        const box = document.querySelector('[aria-controls="' + list.id + '"]');
        box.value = row.innerText.trim();
        if (box.name === "country" && !document.querySelector('[name="region2"]')) {
          box.closest(".apply-flow-block").insertAdjacentHTML("beforeend", ADDS);
        }
        return;
      }
      if (t.closest("#legal-disclaimer-link")) {
        e.preventDefault();
        document.querySelector(".app-dialog__content").style.display = "block";
      } else if (t.closest(".app-dialog__close")) {
        document.querySelector(".app-dialog__content").style.display = "none";
      } else if (t.closest(".apply-flow-input-checkbox__button")) {
        e.preventDefault();
        const box = document.getElementById("legal-disclaimer-checkbox");
        box.checked = !box.checked;
      } else if (t.closest('[data-qa="applyFlowPaginationNextButton"]')) {
        keep(document.getElementById("flow"));
        at++;
        document.getElementById("flow").innerHTML = SECTIONS[at];
      } else if (t.closest(".apply-flow-pagination__submit-button")) {
        keep(document.getElementById("flow"));
        fetch("/apply/submit", { method: "POST", body: JSON.stringify(sent) }).then(() => {
          if(${walk === "confirmed"}){
            history.pushState(null,"",location.pathname+"/apply/confirmation");
            document.getElementById("flow").innerHTML="<h1>Your application has been submitted.</h1>";
          }else document.getElementById("flow").innerHTML = "<p>Thank you for applying.</p>";
        });
      }
    });
    document.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.querySelector("[name=primary-email]")) {
        keep(f);
        document.getElementById("flow").innerHTML = CODE;
        document.querySelector("oj-dialog").remove();
      } else if (f.classList.contains("pin-code-verification")) {
        const code = [...f.querySelectorAll("input")].map((i) => i.value).join("");
        if (code === ${JSON.stringify(ORACLE_CODE)}) document.getElementById("flow").innerHTML = SECTIONS[0];
      }
    });`;
  return (
    `<!doctype html><html><head><link rel="stylesheet" href="https://${OFF_HOST_ASSET}">` +
    `<script>${js}</script></head>` +
    `<body>${COOKIE_BANNER}${DIALOG}<div id="flow">${EMAIL_VIEW}</div></body></html>`
  );
}

// What the browser asked for, the stub's count of Submit presses that reached it, and what each
// press sent.
export type OracleTraffic = {
  requests: string[];
  submits: number;
  sent: Record<string, string>[];
};

// The real Chromium, with one route on each context: the made-up Oracle host is served the walk,
// its Submit counted, and every other request aborted, so the browser never reaches the network.
// The driver's guard still checks each request first (Playwright runs the later-registered route
// first) and falls back to this route, which serves or aborts it, so the proxy sees nothing.
export function routedOracleChromium(
  page: () => string,
  traffic: OracleTraffic,
): GenericBrowserLauncher {
  return {
    async launch(options) {
      const browser = await chromium.launch(options);
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            traffic.requests.push(`${request.method()} ${url.host}${url.pathname}`);
            if (url.protocol !== "https:" || url.host !== ORACLE_HOST) {
              await route.abort();
              return;
            }
            if (request.method() === "POST" && url.pathname === "/apply/submit") {
              traffic.submits++;
              traffic.sent.push(JSON.parse(request.postData() ?? "{}"));
              await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
              return;
            }
            await route.fulfill({ status: 200, contentType: "text/html", body: page() });
          });
          return context as unknown as Awaited<
            ReturnType<Awaited<ReturnType<GenericBrowserLauncher["launch"]>>["newContext"]>
          >;
        },
        close: () => browser.close(),
      };
    },
  };
}
