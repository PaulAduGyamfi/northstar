import type { GenericBrowserLauncher } from "@northstar/gateways";
import { chromium } from "playwright-core";

// A synthetic Oracle Recruiting Cloud apply flow for the worker's Oracle end-to-end test (NS-391):
// the email step with its terms notice, the six-box code step, then the sections, Submit last.
// The markup copies the 2026-12-10 recording's structure (`specs/NS-391/recorded-oracle.md`, and
// the gateway's own fixtures in `packages/gateways/src/apply/browser/test/oracle-page.ts`):
// Oracle's classes, names and markers, with made-up labels, question ids and values. Test code
// only (excluded from the build).

export const ORACLE_HOST = "examplecorp.fa.us2.oraclecloud.com";
export const ORACLE_POSTING = `https://${ORACLE_HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
// The code the fake verification port hands back, and the only one the stub takes.
export const ORACLE_CODE = "111111";
const NOTICE = "By applying you agree to the made-up terms of Example Corp.";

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
const CONTACT = form(
  block(
    "personal-information-basic",
    input("firstName", "First Name", 39) +
      input("lastName", "Last Name", 40) +
      `<input type="tel" aria-label="Phone Number" maxlength="30">`,
  ) + next,
);
const EMPTY_TILES = form(
  block(
    "tile-profile-items",
    `<h3>Education</h3><button type="button" data-qa="add1">Add Education</button>`,
  ) + next,
);
// A returning applicant's saved item: Paul never approved it, so the run stops before Submit.
const SAVED_TILES = form(
  block(
    "tile-profile-items",
    `<h3>Education</h3><div class="tile">Example University</div>` +
      `<button type="button" aria-label="Edit">e</button><button type="button" aria-label="Delete">d</button>` +
      `<button type="button" data-qa="add1">Add Education</button>`,
  ) + next,
);
// An employer question nothing in the package answers: the run stops before Submit.
const QUESTION = form(
  block(
    "disqualification-questions",
    question("300000999", 1, "Have you held a security clearance in the last ten years?"),
  ) + next,
);
const SIGNATURE = form(
  block("apply-flow-e-signature", `<p>I attest that…</p>${input("fullName", "Full Name", 41)}`) +
    submit,
);

export type OracleWalk = "plain" | "question" | "saved";
const WALKS: Record<OracleWalk, string[]> = {
  plain: [CONTACT, EMPTY_TILES, SIGNATURE],
  question: [CONTACT, EMPTY_TILES, QUESTION, SIGNATURE],
  saved: [CONTACT, SAVED_TILES, SIGNATURE],
};

// The whole flow as one page, behaving as Oracle's app does: the link opens the notice, the toggle
// ticks the hidden box, the email's Next shows the code step, the right code shows the first
// section, each Next the following one, and Submit posts to the site (which the stub counts).
export function oraclePage(walk: OracleWalk): string {
  const js = `
    const CODE = ${JSON.stringify(CODE_VIEW)};
    const SECTIONS = ${JSON.stringify(WALKS[walk])};
    let at = 0;
    document.addEventListener("click", (e) => {
      const t = e.target;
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
        at++;
        document.getElementById("flow").innerHTML = SECTIONS[at];
      } else if (t.closest(".apply-flow-pagination__submit-button")) {
        fetch("/apply/submit", { method: "POST" }).then(() => {
          document.getElementById("flow").innerHTML = "<p>Thank you for applying.</p>";
        });
      }
    });
    document.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.querySelector("[name=primary-email]")) {
        document.getElementById("flow").innerHTML = CODE;
        document.querySelector("oj-dialog").remove();
      } else if (f.classList.contains("pin-code-verification")) {
        const code = [...f.querySelectorAll("input")].map((i) => i.value).join("");
        if (code === ${JSON.stringify(ORACLE_CODE)}) document.getElementById("flow").innerHTML = SECTIONS[0];
      }
    });`;
  return (
    `<!doctype html><html><head><script>${js}</script></head>` +
    `<body>${DIALOG}<div id="flow">${EMAIL_VIEW}</div></body></html>`
  );
}

// What the browser asked for, and the stub's count of Submit presses that reached it.
export type OracleTraffic = { requests: string[]; submits: number };

// The real Chromium, with one route on each context: the made-up Oracle host is served the walk,
// its Submit counted, and every other request aborted, so the browser never reaches the network.
// The checking proxy and the driver's guard stay in place: the route answers before either.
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
