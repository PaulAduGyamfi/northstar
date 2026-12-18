// A synthetic page built like the 2026-12-10 Ashby recordings (NS-373, `specs/NS-373/spec.md`):
// Ashby's own classes and markup shapes, made-up labels and names. Shared by the reader's and the
// driver's tests, which run it in real Chromium with every request aborted.

// A required mark as the recording showed it: a generated class on the question's title.
export const REQ = "_required_x1y2_91";
export const title = (text: string, required: boolean, forId?: string) =>
  `<label class="ashby-application-form-question-title${required ? ` ${REQ}` : ""}"${
    forId ? ` for="${forId}"` : ""
  }>${text}</label>`;
export const entry = (path: string, inner: string) =>
  `<div class="ashby-application-form-field-entry" data-field-path="${path}">${inner}</div>`;
export const text = (path: string, label: string, required: boolean, own = false, type = "text") =>
  entry(
    path,
    `${title(label, required, `f-${path}`)}<input type="${type}" id="f-${path}" name="${path}"${
      own ? " required" : ""
    }>`,
  );
export const yesNo = (path: string, label: string, name: string) =>
  entry(
    path,
    `${title(label, true)}<div class="ashby-application-form-input-yesno">` +
      `<button aria-pressed="false">Yes</button><button aria-pressed="false">No</button>` +
      `<input type="checkbox" name="${name}" tabindex="-1" style="display:none"></div>`,
  );
export const radios = (name: string, label: string, options: string[], survey = false) =>
  `<div>${title(label, !survey)}<fieldset class="ashby-application-form-input-radio-group">${options
    .map(
      (o, i) =>
        `<div class="ashby-application-form-input-radio-group-option"><span>` +
        `<input type="radio" class="ashby-application-form-input-radio-group-option-radio" ` +
        `name="${name}" id="${name}-labeled-radio-${i}"></span>` +
        `<label for="${name}-labeled-radio-${i}">${o}</label></div>`,
    )
    .join("")}</fieldset></div>`;

export const QUESTIONS = [
  text("_systemfield_name", "Name", true, true),
  text("_systemfield_email", "Email", true, true, "email"),
  entry(
    "_systemfield_resume",
    `${title("Resume", false, "_systemfield_resume")}<input type="file" id="_systemfield_resume" tabindex="-1">` +
      `<button class="ashby-application-form-input-file-dropzone-upload">Upload File</button>`,
  ),
  text("q-website", "Website", false),
  yesNo("q-authorized", "Are you authorized to work in the US?", "auth-box"),
  entry(
    "_systemfield_location",
    `${title("Where are you located?", true)}<input class="ashby-application-form-input-autocomplete" ` +
      `role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false">` +
      `<button>Clear</button>`,
  ),
  radios("q-heard", "How did you hear about us?", ["A friend", "A job board"]),
  entry(
    "q-why",
    `${title("Why do you want to work here?", true, "f-why")}<textarea id="f-why" name="q-why" maxlength="2000"></textarea>`,
  ),
];

// The whole page: the uploader outside the container, the application container, the submit
// button after it, and the voluntary survey in its own container.
export const pageHtml = (
  questions: string[] = QUESTIONS,
  options: { extraInContainer?: string; submits?: number; form?: boolean; script?: string } = {},
) => {
  const app =
    `<div class="ashby-application-form-autofill-uploader"><div class="ashby-application-form-autofill-input-root">` +
    `<input type="file" tabindex="-1"><button>Autofill from resume</button></div></div>` +
    `<div class="ashby-application-form-container"><div class="ashby-application-form-section-container">` +
    `${questions.join("")}${options.extraInContainer ?? ""}</div></div>` +
    `<button class="ashby-application-form-submit-button">Submit Application</button>`.repeat(
      options.submits ?? 1,
    ) +
    `<div class="ashby-survey-form-container"><div class="ashby-application-form-container">` +
    `<div class="ashby-application-form-section-container">` +
    `${radios("survey-q", "Voluntary question", ["Option A", "Option B"], true)}</div></div></div>`;
  const body = options.form ? `<form>${app}</form>` : `<div id="form" role="tabpanel">${app}</div>`;
  return `<!doctype html><html><body>${body}${options.script ? `<script>${options.script}</script>` : ""}</body></html>`;
};

// NS-462, from the 2026-12-16 recordings: a required phone entry whose texting-consent box holds
// the notice (rich text shown with `contenteditable="false"`) and two radios under one name.
export const phoneWithConsent = (
  path: string,
  name: string,
  radio: { checked?: boolean; required?: boolean; ariaRequired?: boolean; third?: boolean } = {},
) => {
  const one = (i: number, words: string) =>
    `<label><input type="radio" name="${name}"${radio.checked && i === 0 ? " checked" : ""}${
      radio.required ? " required" : ""
    }${radio.ariaRequired ? ' aria-required="true"' : ""}><div><div><div role="textbox" contenteditable="false"><p><strong>${words}</strong></p></div></div></div></label>`;
  return entry(
    path,
    `${title("Phone Number", true, `f-${path}`)}<input type="tel" class="ashby-application-form-input-text" ` +
      `id="f-${path}" name="${path}" required>` +
      `<div class="ashby-application-form-texting-consent-description"><div><div>` +
      `<div role="textbox" contenteditable="false"><p><strong>Texting</strong></p><p><a href="#">Terms</a></p></div>` +
      `</div></div><div>${one(0, "Yes - I consent to receiving text messages")}${one(
        1,
        "No - I do not consent to receiving text messages",
      )}${radio.third ? one(2, "Maybe") : ""}</div></div>`,
  );
};

// NS-462: Ashby's education history entry as recorded: one school entry (a combobox and its clear
// button, degree and field of study boxes, month and year selects for both dates, a "Still
// Student?" checkbox), its Delete button and "+ Add Education".
export const education = (
  options: {
    required?: boolean;
    degree?: string;
    month?: boolean;
    student?: boolean;
    // A month list whose first option is a real month, with no empty placeholder.
    noPlaceholder?: boolean;
  } = {},
) => {
  const select = (n: number, chosen: boolean) =>
    `<div class="ashby-application-form-input-dropdown"><select class="ashby-application-form-input-dropdown-select">` +
    `${options.noPlaceholder && n === 12 ? "" : '<option value="">Pick</option>'}${Array.from(
      { length: n },
      (_, i) => `<option value="${i + 1}"${chosen && i === 0 ? " selected" : ""}>${i + 1}</option>`,
    ).join("")}</select></div>`;
  const date = (label: string, id: string, chosen: boolean) =>
    `<div>${title(label, false, id)}<div id="${id}">${select(12, chosen)}${select(120, false)}</div></div>`;
  return entry(
    "_systemfield_education_history",
    `${title("Education History", options.required ?? false, "edu")}<div>` +
      `<div class="ashby-application-form-input-education-entry">` +
      `<div class="ashby-application-form-input-education-entry-header"><span></span>` +
      `<button class="ashby-application-form-input-education-entry-delete"><span>Delete</span></button></div>` +
      `<div><div>${title("School", false, "edu-school")}<div>` +
      `<input class="ashby-application-form-input-autocomplete" role="combobox" id="edu-school"><button></button></div></div>` +
      `<div><div>${title("Degree", false, "edu-degree")}<input class="ashby-application-form-input-text" type="text" id="edu-degree"${
        options.degree ? ` value="${options.degree}"` : ""
      }></div>` +
      `<div>${title("Field of Study", false, "edu-field")}<input class="ashby-application-form-input-text" type="text" id="edu-field"></div></div>` +
      `<div>${date("Start Date", "edu-start", options.month ?? false)}<div>${date("End Date", "edu-end", false)}` +
      `<label class="ashby-application-form-question-title" for="edu-student">Still Student?<div><span>` +
      `<input type="checkbox" id="edu-student"${options.student ? " checked" : ""}></span></div></label></div></div>` +
      `</div></div></div>` +
      `<button class="ashby-application-form-input-education-add">+ Add Education</button>`,
  );
};

// A checkbox question shaped like Plaid's 2026-12-17 recording (NS-466): a plain element holding
// the field path (no Ashby class), the fieldset with the required title inside it whose `for` is
// the path, and each box named by its option's own words, with an id that changes every load.
export const pathCheckboxes = (
  path: string,
  label: string,
  options: string[],
  shape: { names?: string[]; titleFor?: string; idPrefix?: string } = {},
) =>
  `<div data-field-path="${path}" data-field-entry-id="${path}-entry">` +
  `<fieldset class="_container_x1 _fieldEntry_x2 ashby-application-form-input-checkbox-group">` +
  `${title(label, true, shape.titleFor ?? path)}${options
    .map((o, i) => {
      const id = `${shape.idPrefix ?? "a1b2"}-${path}-${i}`;
      return (
        `<div class="ashby-application-form-input-checkbox-group-option">` +
        `<span class="ashby-application-form-input-checkbox-group-option-checkbox">` +
        `<input type="checkbox" id="${id}" name="${shape.names?.[i] ?? o}"></span>` +
        `<label class="ashby-application-form-input-checkbox-group-option-label" for="${id}">${o}</label></div>`
      );
    })
    .join("")}</fieldset></div>`;

// A radio question shaped like the 2026-12-18 look at two public pages (NS-532): the same holder,
// its radios sharing one name of a random id, new on every load, and the question's field path.
export const pathRadios = (
  path: string,
  label: string,
  options: string[],
  shape: { load?: string; required?: boolean; titleFor?: string; named?: string } = {},
) => {
  const random = `${(shape.load ?? "a").repeat(8)}-0000-4000-8000-000000000001`;
  const name = `${random}_${shape.named ?? path}`;
  return (
    `<div data-field-path="${path}" data-field-entry-id="${random}_${path}">` +
    `<fieldset class="_container_x1 _fieldEntry_x2 ashby-application-form-input-radio-group">` +
    `${title(label, shape.required ?? true, shape.titleFor ?? path)}${options
      .map(
        (o, i) =>
          `<div class="ashby-application-form-input-radio-group-option"><span>` +
          `<input type="radio" id="${name}-labeled-radio-${i}" name="${name}" ` +
          `class="ashby-application-form-input-radio-group-option-radio"></span>` +
          `<label for="${name}-labeled-radio-${i}">${o}</label></div>`,
      )
      .join("")}</fieldset></div>`
  );
};
