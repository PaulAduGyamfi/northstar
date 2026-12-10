import type { DomDocument } from "../browser/collect.js";
import { doc, el, type FakeElement } from "../browser/test/dom.js";

// RECORDED form structures (NS-142 slice 2, #76), fetched 2026-11-27 with plain GET requests of
// public application pages. Only the form's STRUCTURE is kept: each control's tag, type, name, id,
// role and required flag, the buttons and the CAPTCHA widget. Everything else is synthetic: no
// posting text, company, person, email, phone or label a company wrote. Company-specific ids
// (Greenhouse question numbers, Lever card UUIDs) are replaced with synthetic ones of the same
// shape, and a form's repeated custom questions are cut to one of each kind. Labels are kept only
// where the ATS itself writes them ("First Name"). What these showed the driver can't do yet is
// #353 (NS-255).
//
// Slice 3 (2026-11-28, `specs/NS-142/recorded-3.md`), rendered once in headless Chromium with
// every non-GET request refused:
// - SmartRecruiters: the posting page has no form; "Apply" is a script link to the one-click
//   flow, which answered headless Chromium with 403 and a bot check (captcha-delivery.com). Per
//   ADR-0003 nothing went past it, so only the posting page is recorded, and the adapter's field
//   names stay hand-written.
// - Ashby: rendered after the orchestrator allowed cdn.ashbyprd.com and app.ashbyhq.com, and, as
//   the one exception to GET only, the page's own two read-only GraphQL queries for public posting
//   and board data (host `jobs.ashbyhq.com`, path `/api/non-user-graphql`, ops `ApiJobPosting` and
//   `ApiOrganizationFromHostedJobsPageName`, documents starting with `query`); every other non-GET
//   was aborted. Nothing was typed, uploaded or pressed.

export type RecordedControl = {
  tag: "input" | "select" | "textarea" | "button";
  type?: string;
  name?: string;
  id?: string;
  // `combobox` for a react-select dropdown: an input, not a native select.
  role?: string;
  required: boolean;
  // Hidden from sight by a class (Greenhouse's file inputs, Lever's hCaptcha submit).
  hiddenByClass?: boolean;
  // A radio's or checkbox's label (synthetic), or an ATS-written label.
  label?: string;
  // Any other attribute the recording kept (NS-316: tabindex, aria-hidden, aria-required).
  attrs?: Record<string, string>;
};

export type RecordedForm = {
  // Host and path shape only, never the real company's board name.
  source: { host: string; path: string; fetched: string };
  // The form's attributes, or null for a page with no form element at all.
  formAttrs: Record<string, string> | null;
  controls: RecordedControl[];
  // CAPTCHA widgets on the page, outside the form, with the attributes `collectPage` reads.
  captcha: Record<string, string>[];
};

// The keys an adapter can fill a recorded control by: its name, else its id (Greenhouse's new
// board has no names; #353).
export const controlKey = (c: RecordedControl): string | undefined => c.name ?? c.id;

// The attributes the 2026-12-02 recording showed on a required control and on react-select's stand-in.
const ARIA_REQUIRED = { "aria-required": "true" };
const STAND_IN = { tabindex: "-1", "aria-hidden": "true" };

export const RECORDED: {
  greenhouse: RecordedForm;
  greenhouseBoard2026: RecordedForm;
  lever: RecordedForm;
  smartrecruiters: RecordedForm;
  ashby: RecordedForm;
  ashby2026: RecordedForm;
} = {
  // job-boards.greenhouse.io (boards.greenhouse.io redirects here). Server-rendered React (Remix):
  // ids, no names; dropdowns are react-select comboboxes with a required stand-in input after each
  // required one.
  greenhouse: {
    source: { host: "job-boards.greenhouse.io", path: "/<board>/jobs/<id>", fetched: "2026-11-27" },
    formAttrs: { id: "application-form", method: "get", action: "/examplecorp/jobs/4001" },
    controls: [
      { tag: "input", type: "text", id: "first_name", required: true, label: "First Name" },
      { tag: "input", type: "text", id: "last_name", required: true, label: "Last Name" },
      { tag: "input", type: "text", id: "email", required: true, label: "Email" },
      { tag: "input", type: "text", id: "country", role: "combobox", required: false },
      { tag: "button", type: "button", required: false },
      { tag: "input", type: "tel", id: "phone", required: false, label: "Phone" },
      { tag: "input", type: "file", id: "resume", required: false, hiddenByClass: true },
      { tag: "input", type: "file", id: "cover_letter", required: false, hiddenByClass: true },
      { tag: "input", type: "text", id: "question_1001", required: false },
      { tag: "input", type: "text", id: "question_1002", role: "combobox", required: true },
      { tag: "input", required: true },
      { tag: "input", type: "text", id: "gender", role: "combobox", required: false },
      { tag: "input", type: "text", id: "hispanic_ethnicity", role: "combobox", required: false },
      { tag: "input", type: "text", id: "veteran_status", role: "combobox", required: false },
      { tag: "button", type: "submit", required: false },
    ],
    captcha: [],
  },
  // job-boards.greenhouse.io again (NS-316, 2026-12-02, `specs/NS-316/spec.md`): one public
  // posting Paul chose, rendered once in headless Chromium by `specs/NS-316/record-greenhouse.mjs`
  // with only GETs to job-boards.greenhouse.io let through. The page's script hosts
  // (job-boards.cdn.greenhouse.io, s2-recruiting.cdn.greenhouse.io) were refused, so this is the
  // server-rendered structure, and no dropdown list was opened. Kept per control: tag, type, id,
  // role, required, and the tabindex, aria-hidden and aria-required attributes. Question ids are
  // synthetic, repeated education dropdowns are cut to one, and no label, company or posting text
  // is kept.
  greenhouseBoard2026: {
    source: { host: "job-boards.greenhouse.io", path: "/<board>/jobs/<id>", fetched: "2026-12-02" },
    formAttrs: { method: "get", action: "/examplecorp/jobs/4001" },
    controls: [
      { tag: "input", type: "text", id: "first_name", required: false, attrs: ARIA_REQUIRED },
      { tag: "input", type: "text", id: "last_name", required: false, attrs: ARIA_REQUIRED },
      { tag: "input", type: "text", id: "email", required: false, attrs: ARIA_REQUIRED },
      // A required dropdown, react-select's own button, then its stand-in.
      {
        tag: "input",
        type: "text",
        id: "country",
        role: "combobox",
        required: false,
        attrs: ARIA_REQUIRED,
      },
      { tag: "button", type: "button", required: false, attrs: { tabindex: "-1" } },
      { tag: "input", required: true, attrs: STAND_IN },
      { tag: "input", type: "tel", id: "phone", required: false, attrs: ARIA_REQUIRED },
      // An optional dropdown has no stand-in.
      { tag: "input", type: "text", id: "candidate-location", role: "combobox", required: false },
      { tag: "button", type: "button", required: false },
      { tag: "input", type: "file", id: "resume", required: false, hiddenByClass: true },
      { tag: "button", type: "button", required: false },
      { tag: "input", type: "file", id: "cover_letter", required: false, hiddenByClass: true },
      { tag: "input", type: "text", id: "school--0", role: "combobox", required: false },
      { tag: "button", type: "button", required: false, attrs: { tabindex: "-1" } },
      { tag: "input", type: "number", id: "start-year--0", required: false },
      { tag: "button", type: "button", required: false },
      { tag: "input", type: "text", id: "question_1001", required: false },
      {
        tag: "input",
        type: "text",
        id: "question_1002",
        role: "combobox",
        required: false,
        attrs: ARIA_REQUIRED,
      },
      { tag: "button", type: "button", required: false, attrs: { tabindex: "-1" } },
      { tag: "input", required: true, attrs: STAND_IN },
      { tag: "button", type: "submit", required: false },
    ],
    captcha: [],
  },
  // jobs.lever.co/<company>/<posting uuid>/apply. Server-rendered with names. hCaptcha is set to
  // invisible by script, not by a data-size attribute, and its submit button is the form's only
  // type=submit; the visible "Submit application" is a type=button.
  lever: {
    source: {
      host: "jobs.lever.co",
      path: "/<company>/<posting uuid>/apply",
      fetched: "2026-11-27",
    },
    formAttrs: { id: "application-form", method: "POST", enctype: "multipart/form-data" },
    controls: [
      { tag: "input", type: "file", name: "resume", id: "resume-upload-input", required: false },
      { tag: "input", type: "text", name: "name", required: true },
      { tag: "input", type: "email", name: "email", required: true },
      { tag: "input", type: "text", name: "phone", required: false },
      { tag: "input", type: "text", name: "location", id: "location-input", required: true },
      { tag: "input", type: "hidden", name: "selectedLocation", required: false },
      { tag: "input", type: "text", name: "org", required: false },
      { tag: "input", type: "text", name: "urls[LinkedIn]", required: false },
      { tag: "input", type: "text", name: "urls[GitHub]", required: false },
      { tag: "input", type: "text", name: "urls[Portfolio]", required: false },
      { tag: "input", type: "hidden", name: CARD("baseTemplate"), required: false },
      { tag: "input", type: "checkbox", name: CARD("field0"), required: false, label: "Option A" },
      { tag: "input", type: "checkbox", name: CARD("field0"), required: false, label: "Option B" },
      { tag: "input", type: "radio", name: CARD("field1"), required: true, label: "Yes" },
      { tag: "input", type: "radio", name: CARD("field1"), required: true, label: "No" },
      { tag: "textarea", name: CARD("field2"), required: false },
      { tag: "textarea", name: "comments", id: "additional-information", required: false },
      { tag: "input", type: "hidden", name: "h-captcha-response", required: false },
      {
        tag: "button",
        type: "submit",
        id: "hcaptchaSubmitBtn",
        required: false,
        hiddenByClass: true,
      },
      { tag: "button", type: "button", id: "btn-submit", required: false },
    ],
    captcha: [{ class: "h-captcha", id: "h-captcha" }],
  },
  // jobs.smartrecruiters.com/<Company>/<id>-<slug>, a large company's public board. No form: a
  // share-link text box and the page's modal buttons. "Apply" is an <a> (`js-oneclick`), not a
  // control, and opens the one-click flow, which showed a bot check (above).
  smartrecruiters: {
    source: {
      host: "jobs.smartrecruiters.com",
      path: "/<Company>/<id>-<slug>",
      fetched: "2026-11-28",
    },
    formAttrs: null,
    controls: [
      { tag: "input", type: "text", required: false },
      { tag: "button", required: false },
      { tag: "button", required: false },
      { tag: "button", required: false },
      { tag: "button", required: false },
    ],
    captcha: [],
  },
  // jobs.ashbyhq.com/<org>/<posting uuid>/application, a large company's public board. Built by
  // script with NO form element: the controls sit in plain containers, so the driver opens no form
  // and the application is a handoff. Standard fields are `_systemfield_*` (the resume input has
  // only an id); phone is the company's own question here, not a system field. Yes/No questions
  // are buttons over hidden checkboxes; the submit button has no type. Company question ids are
  // synthetic, repeated questions cut to one of each kind, and no label is kept.
  ashby: {
    source: {
      host: "jobs.ashbyhq.com",
      path: "/<org>/<posting uuid>/application",
      fetched: "2026-11-28",
    },
    formAttrs: null,
    controls: [
      // "Autofill from resume" uploader, unnamed.
      { tag: "input", type: "file", required: false },
      { tag: "button", required: false },
      {
        tag: "input",
        type: "text",
        name: "_systemfield_name",
        id: "_systemfield_name",
        required: true,
      },
      { tag: "input", type: "text", name: Q(1), id: Q(1), required: false },
      {
        tag: "input",
        type: "email",
        name: "_systemfield_email",
        id: "_systemfield_email",
        required: true,
      },
      { tag: "input", type: "file", id: "_systemfield_resume", required: true },
      { tag: "button", required: false },
      { tag: "input", type: "tel", name: Q(2), id: Q(2), required: true },
      { tag: "input", role: "combobox", required: false },
      { tag: "button", required: false },
      { tag: "input", type: "text", required: true },
      { tag: "button", required: false, label: "Yes" },
      { tag: "button", required: false, label: "No" },
      { tag: "input", type: "checkbox", name: Q(3), required: false, hiddenByClass: true },
      { tag: "textarea", name: Q(4), id: Q(4), required: false },
      { tag: "input", type: "checkbox", name: "Option A", required: false, label: "Option A" },
      { tag: "input", type: "radio", name: `${Q(5)}_${Q(6)}`, required: false, label: "Option A" },
      { tag: "input", type: "radio", name: `${Q(5)}_${Q(6)}`, required: false, label: "Option B" },
      { tag: "button", required: false },
    ],
    captcha: [],
  },
  // jobs.ashbyhq.com again (NS-373, 2026-12-10, `specs/NS-373/spec.md`): one public posting on
  // Ashby's own board, rendered once by `specs/NS-373/record-ashby.mjs` under slice 3's limits
  // (Paul, 2026-12-10). No form element again. This time each control keeps Ashby's own
  // `ashby-application-form-*` class (the build's hashed classes are dropped), each button its
  // fixed words, and the Yes/No buttons their `aria-pressed`. Question ids are synthetic, and
  // option checkboxes named by their visible words are renamed Option A, B and so on. The ancestors
  // and the reCAPTCHA script are noted in the spec, not here. The page is read as written, in order.
  ashby2026: {
    source: {
      host: "jobs.ashbyhq.com",
      path: "/<org>/<posting uuid>/application",
      fetched: "2026-12-10",
    },
    formAttrs: null,
    controls: [
      { tag: "input", type: "file", required: false, attrs: { tabindex: "-1" } },
      { tag: "button", required: false, label: "Upload file" },
      {
        tag: "input",
        type: "text",
        name: "_systemfield_name",
        id: "_systemfield_name",
        required: true,
        attrs: { class: "ashby-application-form-input-text" },
      },
      {
        tag: "input",
        type: "email",
        name: "_systemfield_email",
        id: "_systemfield_email",
        required: true,
        attrs: { class: "ashby-application-form-input-text" },
      },
      {
        tag: "input",
        type: "file",
        id: "_systemfield_resume",
        required: false,
        attrs: { tabindex: "-1" },
      },
      {
        tag: "button",
        required: false,
        attrs: { class: "ashby-application-form-input-file-dropzone-upload" },
        label: "Upload File",
      },
      {
        tag: "input",
        type: "text",
        name: Q(1),
        id: Q(1),
        required: false,
        attrs: { class: "ashby-application-form-input-text" },
      },
      {
        tag: "input",
        type: "text",
        name: Q(2),
        id: Q(2),
        required: false,
        attrs: { class: "ashby-application-form-input-text" },
      },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "Yes",
      },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "No",
      },
      { tag: "input", type: "checkbox", name: Q(3), required: false, attrs: { tabindex: "-1" } },
      {
        tag: "input",
        role: "combobox",
        required: false,
        attrs: {
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
          "aria-expanded": "false",
          class: "ashby-application-form-input-autocomplete",
        },
      },
      { tag: "button", required: false },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "Yes",
      },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "No",
      },
      { tag: "input", type: "checkbox", name: Q(4), required: false, attrs: { tabindex: "-1" } },
      {
        tag: "input",
        type: "radio",
        name: `${Q(5)}_${Q(6)}`,
        id: `${Q(5)}_${Q(6)}-labeled-radio-0`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(5)}_${Q(6)}`,
        id: `${Q(5)}_${Q(6)}-labeled-radio-1`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(5)}_${Q(6)}`,
        id: `${Q(5)}_${Q(6)}-labeled-radio-2`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(5)}_${Q(6)}`,
        id: `${Q(5)}_${Q(6)}-labeled-radio-3`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(5)}_${Q(6)}`,
        id: `${Q(5)}_${Q(6)}-labeled-radio-4`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "Yes",
      },
      {
        tag: "button",
        required: false,
        attrs: { "aria-pressed": "false", class: "ashby-application-form-input-yesno-option" },
        label: "No",
      },
      { tag: "input", type: "checkbox", name: Q(7), required: false, attrs: { tabindex: "-1" } },
      {
        tag: "textarea",
        name: Q(8),
        id: Q(8),
        required: false,
        attrs: { class: "ashby-application-form-input-textarea" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-0`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-1`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-2`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-3`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-4`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(10)}`,
        id: `${Q(9)}_${Q(10)}-labeled-radio-5`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(11)}`,
        id: `${Q(9)}_${Q(11)}-labeled-radio-0`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(11)}`,
        id: `${Q(9)}_${Q(11)}-labeled-radio-1`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(11)}`,
        id: `${Q(9)}_${Q(11)}-labeled-radio-2`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(11)}`,
        id: `${Q(9)}_${Q(11)}-labeled-radio-3`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "radio",
        name: `${Q(9)}_${Q(11)}`,
        id: `${Q(9)}_${Q(11)}-labeled-radio-4`,
        required: false,
        attrs: { class: "ashby-application-form-input-radio-group-option-radio" },
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option A",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-0`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option B",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-1`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option C",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-2`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option D",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-3`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option E",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-4`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option F",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-5`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option G",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-6`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option H",
        id: `${Q(9)}_${Q(12)}-labeled-checkbox-7`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option I",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-0`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option J",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-1`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option K",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-2`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option L",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-3`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option M",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-4`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option N",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-5`,
        required: false,
      },
      {
        tag: "input",
        type: "checkbox",
        name: "Option O",
        id: `${Q(9)}_${Q(13)}-labeled-checkbox-6`,
        required: false,
      },
      {
        tag: "button",
        required: false,
        attrs: { class: "ashby-application-form-submit-button" },
        label: "Submit Application",
      },
    ],
    captcha: [],
  },
};

// A synthetic Ashby question id, in Ashby's uuid shape.
function Q(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

// A synthetic Lever card field name, in Lever's `cards[<uuid>][<field>]` shape.
function CARD(field: string): string {
  return `cards[00000000-0000-4000-8000-00000000c0de][${field}]`;
}

// A recording as a page in the stand-in DOM, so the driver's own in-page code reads it.
export function recordedPage(r: RecordedForm): DomDocument {
  const controls: FakeElement[] = r.controls.map((c) => {
    const attrs: Record<string, string> = {};
    if (c.type !== undefined) attrs.type = c.type;
    if (c.name !== undefined) attrs.name = c.name;
    if (c.id !== undefined) attrs.id = c.id;
    if (c.role !== undefined) attrs.role = c.role;
    if (c.required) attrs.required = "";
    if (c.hiddenByClass) attrs.class = "hidden";
    Object.assign(attrs, c.attrs ?? {});
    return el(c.tag, attrs, c.label === undefined ? {} : { label: c.label });
  });
  const captcha = r.captcha.map((a) => el("div", a));
  // A page with no form element: its controls are loose on the page.
  if (r.formAttrs === null) return doc([], { others: [...controls, ...captcha] });
  return doc([controls], { others: captcha, formAttrs: r.formAttrs });
}
