import type { JobFormQuestion } from "@northstar/db";
import { GenericField, type GenericFormPage } from "@northstar/domain";

// A generic page as it is kept with the job (NS-374 item 10): the general filler's read page
// stored in `job_form` (ats `generic`), so the draft step and the typed-answer page, which can't
// open a browser, find the questions a stopped package left. Labels and options are the
// employer's text, kept as an ATS's form is: compared by plain code, shown, drafted for, never
// acted on.

export const GENERIC_FORM_ATS = "generic";

// The `job_form` kind closest to the reader's own (the generic kind is kept beside it).
const FORM_KIND: Record<GenericField["kind"], JobFormQuestion["kind"]> = {
  text: "text",
  textarea: "textarea",
  select: "select",
  radio_group: "select",
  combobox: "select",
  checkbox_group: "multi_select",
  file: "file",
};

// The page's fields as `job_form` questions, in page order.
export function pageQuestions(page: Pick<GenericFormPage, "fields">): JobFormQuestion[] {
  return page.fields.map((field, i) => ({
    fieldName: field.locator,
    // A label the reader couldn't show is none: stored empty, read back as none.
    label: field.label ?? "",
    required: field.required,
    kind: FORM_KIND[field.kind],
    choices:
      field.kind === "text" || field.kind === "textarea" || field.kind === "file"
        ? null
        : field.options.map((option) => ({ label: option, value: option })),
    group: i,
    genericKind: field.kind,
    maxLength: field.maxLength,
  }));
}

// The stored page's fields again, or null when any stored field doesn't read back as a reader's
// field (a row written before this slice, or one changed by hand): never a page in part.
export function storedPage(
  questions: readonly JobFormQuestion[],
): Pick<GenericFormPage, "fields"> | null {
  const fields: GenericField[] = [];
  for (const q of questions) {
    const parsed = GenericField.safeParse({
      locator: q.fieldName,
      kind: q.genericKind,
      required: q.required,
      label: q.label === "" ? null : q.label,
      options: (q.choices ?? []).map((c) => c.label),
      maxLength: q.maxLength ?? null,
    });
    if (!parsed.success) return null;
    fields.push(parsed.data);
  }
  if (new Set(fields.map((f) => f.locator)).size !== fields.length) return null;
  return { fields };
}
