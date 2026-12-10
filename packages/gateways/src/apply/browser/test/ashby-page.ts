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
