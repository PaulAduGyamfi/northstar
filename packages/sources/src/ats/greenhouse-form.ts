import type { JobFormQuestion } from "@northstar/db";
import { usesGreenhouseEmbed } from "@northstar/domain";
import { z } from "zod";
import { type FetchDeps, safeFetch } from "../fetch.js";
import { safeJson } from "./greenhouse.js";

// A Greenhouse posting's application questions (NS-227, APPLY-001), from the public job-board API
// with `?questions=true`: the same JSON its hosted application form is built from. The required city
// lookup can live in a separate group. Hidden coordinates are the site's
// own. Never infer compliance or voluntary demographic answers.
// Labels and choices are the employer's text: they are stored and compared by plain code only.

const GreenhouseField = z.object({
  name: z.string().min(1),
  type: z.string(),
  values: z
    .array(z.object({ label: z.string(), value: z.union([z.number(), z.string()]) }))
    .optional(),
});

const Question = z.object({
  required: z.boolean(),
  label: z.string(),
  fields: z.array(GreenhouseField),
});
const GreenhouseForm = z.object({
  id: z.number().int().optional(),
  questions: z.array(Question),
  location_questions: z.unknown().optional(),
  compliance: z.unknown().optional(),
  demographic_questions: z.unknown().optional(),
  data_compliance: z.unknown().optional(),
});

// Check group metadata without retaining sensitive labels or possible answers.
function needsDisclosure(value: unknown, depth = 0): boolean {
  if (value == null) return false;
  if (depth > 5) return true;
  if (Array.isArray(value)) return value.some((item) => needsDisclosure(item, depth + 1));
  if (typeof value !== "object") return true;
  const group = value as Record<string, unknown>;
  for (const key of [
    "required",
    "required_to_apply",
    "requires_consent",
    "requires_processing_consent",
    "requires_retention_consent",
  ]) {
    if (group[key] !== undefined && group[key] !== false) return true;
  }
  return needsDisclosure(group.questions, depth + 1) || needsDisclosure(group.fields, depth + 1);
}

// Greenhouse's field types and what each one is. Anything else makes the form unreadable.
const KINDS: Record<string, JobFormQuestion["kind"]> = {
  input_text: "text",
  textarea: "textarea",
  multi_value_single_select: "select",
  multi_value_multi_select: "multi_select",
  input_file: "file",
  input_hidden: "hidden",
};

// The posting's form, or null when the API didn't answer 200, the answer isn't a form, or a field
// type is one we don't know (a guess would fill the form wrong).
export async function readGreenhouseForm(
  deps: FetchDeps,
  t: { board: string; postingId: string },
): Promise<JobFormQuestion[] | null> {
  const read = await readGreenhouseFormResult(deps, t);
  return read.kind === "form" ? read.questions : null;
}

// The same read, telling apart Greenhouse failing for now (429 or 5xx: worth a retry, and it
// counts against the breaker) from an answer that is no readable form (NS-280 slice 2).
export type GreenhouseFormRead =
  | { kind: "form"; questions: JobFormQuestion[] }
  | { kind: "unavailable"; status: number }
  | { kind: "unreadable" };

export async function readGreenhouseFormResult(
  deps: FetchDeps,
  t: { board: string; postingId: string },
): Promise<GreenhouseFormRead> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t.board)}/jobs/${encodeURIComponent(t.postingId)}?questions=true`;
  const res = await safeFetch(deps, url);
  if (res.status === 429 || res.status >= 500) return { kind: "unavailable", status: res.status };
  if (res.status !== 200) return { kind: "unreadable" };
  const parsed = GreenhouseForm.safeParse(safeJson(res.body));
  if (!parsed.success) return { kind: "unreadable" };
  if (
    (usesGreenhouseEmbed(t.board) || parsed.data.id !== undefined) &&
    String(parsed.data.id) !== t.postingId
  )
    return { kind: "unreadable" };
  const out: JobFormQuestion[] = [];
  for (const [group, q] of parsed.data.questions.entries()) {
    for (const f of q.fields) {
      // Own keys only: a type such as "constructor" must not find Object's built-ins.
      const kind = Object.hasOwn(KINDS, f.type) ? KINDS[f.type] : undefined;
      if (kind === undefined) return { kind: "unreadable" };
      const select = kind === "select" || kind === "multi_select";
      out.push({
        fieldName: f.name,
        label: q.label,
        required: q.required,
        kind,
        choices: select
          ? (f.values ?? []).map((v) => ({ label: v.label, value: String(v.value) }))
          : null,
        group,
      });
    }
  }
  // Greenhouse's own form page draws two required comboboxes its questions API doesn't list as
  // such (the corporate embeds, and ordinary boards read live on 2026-12-20): the city, whenever
  // the API's location question is required, and the phone's country, whenever the phone is.
  // Without them a package is refused at the form as missing required answers. The phone's country
  // isn't necessarily where the applicant lives: it takes their own stored answer, never a guess
  // from a shared calling code.
  const groupData = z.array(Question).nullish().safeParse(parsed.data.location_questions);
  if (!groupData.success) return { kind: "unreadable" };
  const location = groupData.data?.some(
    (q) => q.required && q.fields.some((f) => f.name === "location" && f.type === "input_text"),
  );
  let group = parsed.data.questions.length;
  if (location && !out.some((q) => q.fieldName === "candidate-location"))
    out.push({
      group: group++,
      fieldName: "candidate-location",
      label: "Current location",
      kind: "text",
      required: true,
      choices: null,
    });
  if (
    out.some((q) => q.fieldName === "phone" && q.required) &&
    !out.some((q) => q.fieldName === "country")
  )
    out.push({
      group,
      fieldName: "country",
      label: "Phone country",
      kind: "text",
      required: true,
      choices: null,
    });
  // A required disclosure is never a factual answer or a generic draft.
  // Hold the entire form until a supported explicit answer path is available.
  if (
    [parsed.data.compliance, parsed.data.demographic_questions, parsed.data.data_compliance].some(
      (group) => needsDisclosure(group),
    )
  ) {
    if (!out[0]) return { kind: "unreadable" };
    out[0].disclosureReview = true;
  }
  return { kind: "form", questions: out };
}
