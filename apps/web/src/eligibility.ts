import type { StoredAnswer } from "./answers";

export const WORK_FIELDS = [
  "work_authorization",
  "needs_sponsorship_now",
  "needs_sponsorship_future",
] as const;
export type WorkField = (typeof WORK_FIELDS)[number];
export type Eligibility = Partial<Record<WorkField, "yes" | "no">>;

// For showing saved choices only. The domain checks scope again before filling a form.
export function countryId(country: string) {
  const key = country.trim().replace(/\s+/g, " ").toLowerCase();
  if (/^(?:u\.?s\.?(?:a\.?)?|(?:the )?united states(?: of america)?)$/.test(key))
    return "united states";
  if (/^(?:u\.?k\.?|(?:the )?united kingdom)$/.test(key)) return "united kingdom";
  return key;
}
export function countries(saved: StoredAnswer[]) {
  const names = new Map<string, string>();
  for (const row of saved) {
    if (WORK_FIELDS.some((field) => field === row.field) && row.qualifier)
      names.set(countryId(row.qualifier), row.qualifier);
  }
  return Array.from(names.values());
}
export function initialCountry(saved: StoredAnswer[]) {
  const options = countries(saved);
  return options.length === 1 ? (options[0] ?? "") : "";
}
export function eligibility(saved: StoredAnswer[], country: string): Eligibility {
  const result: Eligibility = {};
  for (const field of WORK_FIELDS) {
    const values = saved
      .filter((row) => row.field === field && countryId(row.qualifier) === countryId(country))
      .map((row) => row.value);
    const value = values[0];
    if ((value === "yes" || value === "no") && values.every((v) => v === value))
      result[field] = value;
  }
  return result;
}
