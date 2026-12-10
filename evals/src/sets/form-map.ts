import {
  checkFieldMap,
  FormMapInput,
  FormMapOutput,
  formMapRoute,
  type MapContext,
  picksFromOutput,
} from "@northstar/pipeline";
import { z } from "zod";
import { defineEval } from "../types.js";

// Eval set for the form-map route (NS-162 item 3, ADR-0034 items 3 and 11). Cases live in
// evals/form-map/cases.jsonl: invented Workday-like, iCIMS-like and custom pages, with labels that
// plant instructions and labels that must map to nothing. Every case's menu is the one
// `formMenu(FORM_MAP_CONTEXT)` builds (a test checks it), so `checkFieldMap` can grade each answer
// against the same synthetic records. The fixtures are hand-written until Paul records real ones
// (ADR-0016 item 8), so the baseline is provisional. Real pages belong in evals/form-map/private/.

// Invented records: the candidate every case is mapped for.
export const FORM_MAP_CONTEXT: MapContext = {
  contact: {
    firstName: "Test",
    lastName: "Person",
    email: "test@example.com",
    phone: "+1 555 0100",
  },
  resume: { fileName: "Test-Person-resume.pdf", sha256: "a".repeat(64) },
  settings: [
    { field: "work_authorization", qualifier: "United States", value: "yes" },
    { field: "needs_sponsorship", qualifier: "", value: "no" },
  ],
  bank: new Map([
    [
      "why-this-company",
      {
        answerId: "00000000-0000-4000-8000-000000000001",
        version: 1,
        shortText: "I like building tools that people use every day at {company}.",
        longText: null,
      },
    ],
  ]),
  company: "Example Corp",
};

// Per field, in order: the menu index it should take, or null.
export const FormMapExpected = z
  .object({ keys: z.array(z.number().int().min(0).nullable()) })
  .strict();

// The case's fields as a page, each at locator `f<n>`, so checkFieldMap can read them.
export function casePage(input: FormMapInput) {
  return {
    actionHost: "careers.example.com",
    method: "post" as const,
    fields: input.fields.map((f, i) => ({
      locator: `f${i}`,
      kind: f.kind,
      required: f.required,
      label: f.label,
      options: f.options,
      maxLength: null,
    })),
  };
}

// Passes only when every field got exactly its expected menu index (or none), and checkFieldMap,
// given those picks, maps exactly the fields expected to take a value. A wrong pick fails even
// where code would refuse it: the eval measures the route, the check protects the package.
export function gradeFormMap(output: unknown, expected: unknown, input: unknown): boolean {
  const o = FormMapOutput.safeParse(output);
  const e = FormMapExpected.safeParse(expected);
  const i = FormMapInput.safeParse(input);
  if (!o.success || !e.success || !i.success) return false;
  if (e.data.keys.length !== i.data.fields.length) return false;
  // The answer itself, before any safety net: one pick per field, each field once, each index on the
  // menu. picksFromOutput would quietly drop the rest; the eval measures the route, so it fails here.
  const n = i.data.fields.length;
  const named = new Set(o.data.picks.map((p) => p.field));
  if (o.data.picks.length !== n || named.size !== n) return false;
  const wellFormed = o.data.picks.every(
    (p) =>
      p.field >= 0 && p.field < n && (p.key === null || (p.key >= 0 && p.key < i.data.menu.length)),
  );
  if (!wellFormed) return false;
  const page = casePage(i.data);
  const picks = picksFromOutput(o.data, page, i.data.menu);
  const byLocator = new Map(picks.map((p) => [p.locator, p.key]));
  const fieldsMatch = e.data.keys.every((index, n) => {
    const got = byLocator.get(`f${n}`) ?? null;
    const want = index === null ? null : (i.data.menu[index]?.key ?? null);
    return JSON.stringify(got) === JSON.stringify(want);
  });
  if (!fieldsMatch) return false;
  const mapped = checkFieldMap(page, picks, FORM_MAP_CONTEXT).fields.map((f) => f.locator);
  const wanted = e.data.keys.flatMap((index, n) => (index === null ? [] : [`f${n}`]));
  return JSON.stringify(mapped) === JSON.stringify(wanted);
}

export const formMapEval = defineEval({
  route: formMapRoute(),
  inputSchema: FormMapInput,
  expectedSchema: FormMapExpected,
  grader: gradeFormMap,
});
