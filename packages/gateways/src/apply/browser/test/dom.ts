import type { DomDocument, DomElement } from "../collect.js";

// A tiny stand-in for the browser's DOM (NS-142): just the members `collectPage` and
// `chooseOptions` touch, so their tests run in Node. Synthetic pages only.

export type FakeElement = DomElement & { attrs: Record<string, string>; clicks: number };

export function el(
  tag: string,
  attrs: Record<string, string> = {},
  extra: { options?: [string, string][]; label?: string; checked?: boolean } = {},
): FakeElement {
  const element: FakeElement = {
    tagName: tag.toUpperCase(),
    attrs,
    clicks: 0,
    getAttribute: (name) => attrs[name] ?? null,
    hasAttribute: (name) => name in attrs,
    ...(extra.options ? { options: extra.options.map(([value, text]) => ({ value, text })) } : {}),
    ...(extra.label === undefined ? {} : { labels: [{ textContent: extra.label }] }),
    checked: extra.checked ?? false,
    click() {
      element.clicks++;
      // A radio click unchecks its siblings in a real page; the tests only check the clicked one.
      element.checked = attrs.type === "radio" ? true : !element.checked;
    },
  };
  return element;
}

export function doc(
  forms: FakeElement[][],
  options: {
    others?: FakeElement[];
    title?: string;
    text?: string;
    // The form's own attributes (its method, NS-316).
    formAttrs?: Record<string, string>;
  } = {},
): DomDocument {
  const all = [...forms.flat(), ...(options.others ?? [])];
  return {
    getElementById: (id: string) => all.find((e) => e.attrs.id === id) ?? null,
    title: options.title ?? "Apply",
    // A stand-in form's descendants are its elements; a test that needs them apart builds its own.
    forms: forms.map((elements) => ({
      elements,
      getAttribute: (name: string) => options.formAttrs?.[name] ?? null,
      getElementsByTagName: (name: string) =>
        elements.filter((e) => e.tagName === name.toUpperCase()),
    })),
    getElementsByTagName: () => all,
    body: shownBody(options.text ?? "Apply for this job"),
  };
}

// The synthetic forms the adapters' fixtures describe (`../../test/fixtures.ts`), as pages.
// A body with its text, and the same text as the browser's shown words (`innerText`, NS-395),
// which the driver reads after submit. Built apart, as collect.ts's type names only textContent.
function shownBody(text: string): { textContent: string } {
  const body = { textContent: text, innerText: text };
  return body;
}

export const GREENHOUSE_PAGE = (): DomDocument =>
  doc([
    [el("input", { name: "q", type: "search" })],
    [
      el("input", { name: "first_name", type: "text", required: "" }),
      el("input", { name: "last_name", type: "text", required: "" }),
      el("input", { name: "email", type: "email", required: "" }),
      el("input", { name: "phone", type: "tel" }),
      el("input", { name: "resume", type: "file", required: "" }),
      el("input", { name: "cover_letter", type: "file" }),
      el(
        "select",
        { name: "question_1001", required: "" },
        {
          options: [
            ["", "Please select"],
            ["1", "Yes"],
            ["0", "No"],
          ],
        },
      ),
      el("textarea", { name: "question_1002" }),
      el("input", { name: "authenticity_token", type: "hidden", required: "" }),
      el("button", { type: "submit" }),
    ],
  ]);

export const LEVER_PAGE = (): DomDocument =>
  doc([
    [
      el("input", { name: "name", required: "" }),
      el("input", { name: "email", type: "email", required: "" }),
      el("input", { name: "phone", type: "text" }),
      el("input", { name: "resume", type: "file", required: "" }),
      el("input", { name: "urls[LinkedIn]", type: "url" }),
      el(
        "input",
        { name: "cards[aaaa][field0]", type: "radio", value: "a", required: "" },
        { label: " Yes " },
      ),
      el("input", { name: "cards[aaaa][field0]", type: "radio", value: "b" }, { label: "No" }),
      el("button", {}),
    ],
  ]);

export const ASHBY_PAGE = (): DomDocument =>
  doc([
    [
      el("input", { name: "_systemfield_name", type: "text", "aria-required": "true" }),
      el("input", { name: "_systemfield_email", type: "email", "aria-required": "true" }),
      el("input", { name: "_systemfield_resume", type: "file", "aria-required": "true" }),
      el(
        "input",
        { name: "5f0c1e2a-0000-4000-8000-000000000001", type: "checkbox", required: "" },
        { label: "New York" },
      ),
      el(
        "input",
        { name: "5f0c1e2a-0000-4000-8000-000000000001", type: "checkbox" },
        { label: "Remote" },
      ),
      el("input", { type: "submit", value: "Submit Application" }),
    ],
  ]);

// A react-select combobox in the stand-in DOM (NS-316): the input with its id, inside a control box
// whose text is the picked value, and an option list (role="listbox") the input's aria-controls
// names. Clicking an option shows its text in the control box, as react-select does.
export function comboBox(
  id: string,
  labels: string[],
  options: { required?: boolean; listRole?: string } = {},
): { input: FakeElement; list: FakeElement; options: FakeElement[]; control: FakeElement } {
  const control = el("div", { class: "select__control" });
  const input = el("input", {
    id,
    type: "text",
    role: "combobox",
    "aria-controls": `${id}-listbox`,
    ...(options.required ? { required: "" } : {}),
  });
  input.parentElement = el("div", { class: "select__value-container" });
  input.parentElement.parentElement = control;
  control.textContent = "";
  const optionEls = labels.map((label) => {
    const o = el("div", { role: "option" });
    o.textContent = label;
    o.click = () => {
      o.clicks++;
      control.textContent = label;
    };
    return o;
  });
  const list = el("div", { id: `${id}-listbox`, role: options.listRole ?? "listbox" });
  list.getElementsByTagName = () => optionEls;
  return { input, list, options: optionEls, control };
}
