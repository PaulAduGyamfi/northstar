import { z } from "zod";

// "What jobs you want" on Settings (NS-298 slice 2): the search preferences as the API answers
// them, the form, the body it sends, and every answer in plain words. The API checks each field
// with the same function as `jobs prefs set`; nothing here decides what is valid.

const Remote = z.enum(["onsite", "hybrid", "remote"]);
export type RemoteKind = z.infer<typeof Remote>;

export const JobPreferencesBody = z.object({
  set: z.boolean(),
  values: z.object({
    titles: z.array(z.string()),
    seniority: z.array(z.string()),
    locations: z.array(z.string()),
    remote: z.array(Remote),
    dealbreakers: z.array(z.string()),
    compFloor: z.number().nullable(),
    compTarget: z.number().nullable(),
    currency: z.string(),
  }),
});
export type JobPreferences = z.infer<typeof JobPreferencesBody>["values"];

// The ways of working, in the page's words and order.
export const REMOTE_CHOICES: { value: RemoteKind; label: string }[] = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid (some days in the office)" },
  { value: "onsite", label: "In the office" },
];

// Each list is a box with one item per line; pay is typed as digits.
export type JobForm = {
  titles: string;
  seniority: string;
  locations: string;
  remote: RemoteKind[];
  dealbreakers: string;
  compFloor: string;
  compTarget: string;
  currency: string;
};

export function initialJobForm(v: JobPreferences): JobForm {
  return {
    titles: v.titles.join("\n"),
    seniority: v.seniority.join("\n"),
    locations: v.locations.join("\n"),
    remote: v.remote,
    dealbreakers: v.dealbreakers.join("\n"),
    compFloor: v.compFloor === null ? "" : String(v.compFloor),
    compTarget: v.compTarget === null ? "" : String(v.compTarget),
    currency: v.currency,
  };
}

// One item per line; empty lines dropped.
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

// Spaces and the thousands separators people type ("90,000", "90 000") are dropped from pay. A dot
// is kept: "95000.00" would otherwise become 100 times the pay, so it is refused instead.
const pay = (text: string) => text.replace(/[\s,]/g, "");

// The POST body for the whole form.
export function jobBody(form: JobForm): string {
  return JSON.stringify({
    titles: lines(form.titles),
    seniority: lines(form.seniority),
    locations: lines(form.locations),
    remote: form.remote,
    dealbreakers: lines(form.dealbreakers),
    compFloor: pay(form.compFloor),
    compTarget: pay(form.compTarget),
    currency: form.currency.trim(),
  });
}

// What to fix for each field the API refused, in the page's own words.
const FIX: Record<string, string> = {
  titles: "Job titles: one per line, no commas, at most 50, each up to 100 characters.",
  seniority: "Level: one per line, no commas, at most 50, each up to 100 characters.",
  locations: "Places: one per line, no commas, at most 50, each up to 100 characters.",
  remote: "Ways of working: choose from the three boxes.",
  dealbreakers:
    "Words that rule a job out: one per line, no commas, at most 50, each up to 100 characters.",
  currency: "Currency: three letters, like USD or EUR.",
  compFloor: "Lowest pay: a whole number per year, like 90000, or leave it empty.",
  compTarget:
    "Pay you're aiming for: a whole number per year, like 120000, no lower than your lowest pay, or leave it empty.",
};

// The fields the API named in its refusal (`invalid:titles,compTarget`), each as a sentence. An
// unknown name is left out, never shown raw.
export function jobFixLines(error: unknown): string[] {
  if (typeof error !== "string" || !error.startsWith("invalid:")) return [];
  return error
    .slice("invalid:".length)
    .split(",")
    .flatMap((field) => (Object.hasOwn(FIX, field) ? [FIX[field] as string] : []));
}

const jobs = (n: number) => (n === 1 ? "1 job" : `${n} jobs`);

// What the page says after Save, from the API's status and answer.
export function jobSaveWords(
  status: number,
  body: { saved?: unknown; rescored?: unknown; error?: unknown },
): string[] {
  if (status === 200) {
    if (body.saved !== true) return ["Nothing changed: your choices were already saved."];
    return [
      typeof body.rescored === "number"
        ? `Saved. ${jobs(body.rescored)} checked again against your new choices.`
        : "Saved. Your jobs will be checked again against your new choices when Northstar next can.",
    ];
  }
  if (status === 400) {
    const fixes = jobFixLines(body.error);
    return fixes.length > 0 ? ["Not saved:", ...fixes] : ["Not saved: check each box."];
  }
  if (status === 401) return ["Not saved: sign in again."];
  return ["Not saved. Try again in a moment."];
}
