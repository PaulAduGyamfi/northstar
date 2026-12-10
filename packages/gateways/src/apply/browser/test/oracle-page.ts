// Synthetic Oracle Recruiting Cloud views built like the 2026-12-10 recording (NS-391,
// `specs/NS-391/recorded-oracle.md`): Oracle's own classes, names and markers, made-up labels,
// question ids and values. Shared by the reader's and the picker's tests, which run it in real
// Chromium with every request aborted.

const doc = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const cookieBanner =
  `<div role="dialog" aria-label="Cookie Consent Message" class="orc-cookie-banner">` +
  `<button type="button">Accept All</button><button type="button">Reject All</button></div>`;

export const emailView = (extra = "", honeypotShown = false) =>
  doc(
    `${cookieBanner}<form data-bind="submit: next">` +
      `<label class="input-row__label input-row__label--required" for="primary-email-0">Email Address</label>` +
      `<input id="primary-email-0" name="primary-email" type="email" autocomplete="email" aria-required="true">` +
      `<label for="honey-pot-1">honeypot</label>` +
      `<input id="honey-pot-1" name="honey-pot" type="text" tabindex="-1"${
        honeypotShown ? "" : ' aria-hidden="true"'
      }>` +
      `<input id="legal-disclaimer-checkbox" type="checkbox" required class="input-row__hidden-control" style="display:none">` +
      `<label for="legal-disclaimer-checkbox"><span class="apply-flow-input-checkbox__button" style="display:inline-block;width:16px;height:16px"></span>` +
      `I agree with the <a id="legal-disclaimer-link" href="#">terms and conditions</a></label>` +
      extra +
      `<button type="button" class="apply-flow-pagination__button" data-qa="emailVerificationCancelButton">Cancel</button>` +
      `<button type="submit" class="apply-flow-pagination__button" aria-label="Next">Next</button>` +
      `</form>`,
  );

export const codeView = (boxes = 6, extra = "") =>
  doc(
    `${cookieBanner}<form class="pin-code-verification">${Array.from(
      { length: boxes },
      (_, i) =>
        `<input class="pin-code-input__input" type="text" maxlength="1" aria-label="Digit ${i + 1}">`,
    ).join("")}${extra}<button type="submit">Verify</button></form>`,
  );

const block = (kind: string, inner: string) =>
  `<div class="apply-flow-block apply-flow-block--${kind}">${inner}</div>`;
const input = (name: string, label: string, required: boolean, type = "text", n = 39) =>
  `<label class="input-row__label${required ? " input-row__label--required" : ""}" for="${name}-${n}">${label}</label>` +
  `<input id="${name}-${n}" name="${name}" type="${type}"${required ? ' aria-required="true"' : ""}>`;
export const combo = (name: string, label: string, rows: string[] = [], listName = name) =>
  `<label class="input-row__label input-row__label--required" for="${name}-7">${label}</label>` +
  `<input id="${name}-7" name="${name}" role="combobox" class="cx-select-input" aria-haspopup="grid" ` +
  `aria-controls="${listName}-7-listbox" aria-required="true">` +
  `<button type="button" id="${name}-7-reset-button">x</button><button type="button" id="${name}-7-toggle-button">v</button>` +
  `<div class="cx-select__list" id="${listName}-7-listbox" role="grid">${rows
    .map((r) => `<div role="row"><span role="gridcell">${r}</span></div>`)
    .join("")}</div>`;
export const question = (qid: string, n: number, text: string) =>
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

export const sectionOne = (extra = "") =>
  doc(
    `${cookieBanner}<form class="apply-flow__content-form">` +
      block(
        "profile-import",
        `<button type="button">Resume</button><input type="file" class="apply-flow-profile-import-awli__file-upload">`,
      ) +
      block(
        "file-upload",
        `<label for="attachment-upload-3">Cover Letter</label><input type="file" id="attachment-upload-3" name="attachment-upload">` +
          input("siteLink-1", "Link 1", false, "url"),
      ) +
      block(
        "personal-information-basic",
        `<ul role="radiogroup" aria-label="Title"><li><button type="button" role="radio" class="cx-select-pill-section">Mr.</button></li>` +
          `<li><button type="button" role="radio" class="cx-select-pill-section">Ms.</button></li></ul>` +
          input("firstName", "First Name", true) +
          input("lastName", "Last Name", true) +
          input("namInformation15", "Preferred Full Name", true) +
          input("middleNames", "Middle Name", false) +
          `<label for="email-40">Email</label><input id="email-40" name="email" type="email" disabled>` +
          `<button type="button">Edit</button>` +
          combo("phoneNumber", "Country Code", ["+1 United States", "+44 United Kingdom"]) +
          `<input type="tel" aria-label="Phone Number" maxlength="30">`,
      ) +
      block(
        "personal-information-address-v2",
        combo("country", "Country", ["United States", "United States Minor Outlying Islands"]) +
          combo("postalCode", "ZIP Code") +
          `<label class="input-row__label input-row__label--required" for="addressLine1-8">Address Line 1</label>` +
          `<input id="addressLine1-8" name="addressLine1" role="combobox" class="cx-select-input cx-select-input--auto-suggest" aria-controls="addressLine1-8-listbox" aria-required="true">` +
          input("addressLine2", "Address Line 2", false),
      ) +
      extra +
      next +
      `</form>`,
  );

export const sectionThree = (extra = "") =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "disqualification-questions",
        question("300000111", 1, "Are you legally authorized to work in the country of this job?") +
          question("300000222", 2, "Will you now or in the future require sponsorship?"),
      ) +
      extra +
      next +
      `</form>`,
  );

export const lastSection = () =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "diversity",
        `<input type="checkbox" id="af-checkbox-5" style="display:none"><label class="apply-flow-input-checkbox" for="af-checkbox-5">Other Veteran</label>` +
          combo("gender", "Gender"),
      ) +
      block(
        "apply-flow-e-signature",
        `<p>I attest that…</p><button type="button" class="text-truncate__toggle">Show More</button>` +
          input("fullName", "Full Name", true),
      ) +
      submit +
      `</form>`,
  );

// Section 2: saved profile tiles with their Edit, Delete and Add buttons, no field of its own.
export const sectionTwo = () =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "tile-profile-items",
        `<h3>Education</h3><div class="tile">Example University</div>` +
          `<button type="button" aria-label="Edit">e</button><button type="button" aria-label="Delete">d</button>` +
          `<button type="button" data-qa="add1">Add Education</button>`,
      ) +
      block("skill", `<button type="button" data-qa="add2">Add Skill</button>`) +
      next +
      `</form>`,
  );

// Slice 3c's walk: a section with only the contact boxes (no address or phone country code),
// and a last section with only the e-signature, both built from the recorded blocks.
export const contactSection = () =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "personal-information-basic",
        input("firstName", "First Name", true) +
          input("lastName", "Last Name", true) +
          `<input type="tel" aria-label="Phone Number" maxlength="30">`,
      ) +
      next +
      `</form>`,
  );

export const signatureSection = () =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "apply-flow-e-signature",
        `<p>I attest that…</p>${input("fullName", "Full Name", true)}`,
      ) +
      submit +
      `</form>`,
  );

// Section 2 for a first-time applicant's walk: the tile blocks with only their Add buttons.
export const emptyTilesSection = () =>
  doc(
    `<form class="apply-flow__content-form">` +
      block(
        "tile-profile-items",
        `<h3>Education</h3><button type="button" data-qa="add1">Add Education</button>`,
      ) +
      block("skill", `<button type="button" data-qa="add2">Add Skill</button>`) +
      next +
      `</form>`,
  );
