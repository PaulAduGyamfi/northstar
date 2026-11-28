import {
  PREFERENCE_DEFAULTS,
  type Preferences,
  type PreferenceValues,
  type SavePreferencesResult,
} from "@northstar/db";
import { applyPreference, type PreferenceField } from "@northstar/sources";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// "What jobs you want" on Settings (NS-298 slice 2, MAT-001/MAT-003, SRC-017): job titles,
// seniority, places, remote or not, pay and deal-breakers. Session only, and a change is always
// Paul's. Each field is checked by `applyPreference`, the same function as `jobs prefs set`, so
// the page can store nothing the CLI would refuse, and a saved change re-scores every open job at
// once, as the CLI does. The two score thresholds stay with `jobs prefs set`: the page keeps them
// as they are. bin.ts wires packages/db, tests fake it.

export type JobPreferencePorts = {
  read: () => Promise<Preferences | null>;
  save: (values: PreferenceValues) => Promise<SavePreferencesResult>;
  // Re-scores every open job for the new version and records it; the number of jobs re-scored,
  // or null when scoring couldn't run (no resume yet). It may throw.
  rescore: (saved: Preferences) => Promise<number | null>;
};

// The fields the page edits, in the order it shows them (and checks them).
const PAGE_FIELDS = [
  "titles",
  "seniority",
  "locations",
  "remote",
  "dealbreakers",
  "currency",
  "compFloor",
  "compTarget",
] as const satisfies readonly PreferenceField[];

const Item = z.string().max(1000);
const Values = z.object({
  titles: z.array(z.string()),
  seniority: z.array(z.string()),
  locations: z.array(z.string()),
  remote: z.array(z.enum(["onsite", "hybrid", "remote"])),
  dealbreakers: z.array(z.string()),
  compFloor: z.number().int().nullable(),
  compTarget: z.number().int().nullable(),
  currency: z.string(),
});

// Shaped only, with generous limits: `applyPreference` decides what is valid and names each field
// it refuses, so the page can say which to fix.
const Input = z.object({
  titles: z.array(Item).max(200),
  seniority: z.array(Item).max(200),
  locations: z.array(Item).max(200),
  remote: z.array(Item).max(10),
  dealbreakers: z.array(Item).max(200),
  // Pay as typed: digits, or empty for none.
  compFloor: z.string().max(100),
  compTarget: z.string().max(100),
  currency: z.string().max(100),
});
type Input = z.infer<typeof Input>;

// One field as `jobs prefs set` takes it: a list joined by commas (the CLI's own separator), and
// "-" for an empty one, which clears it. A line holding a comma would be split into two choices
// Paul never typed ("Austin, TX" as "Austin" and "TX"), and a line of only "-" would clear the
// whole list, so either refuses the field (null) instead.
function rawOf(input: Input, field: (typeof PAGE_FIELDS)[number]): string | null {
  const value = input[field];
  if (Array.isArray(value)) {
    const items = value.map((v) => v.trim()).filter((v) => v !== "");
    if (items.some((v) => v.includes(",") || v === "-")) return null;
    return items.length === 0 ? "-" : items.join(", ");
  }
  return value.trim() === "" && field !== "currency" ? "-" : value;
}

// Every page field applied in turn to the current preferences through `applyPreference`. The pay
// is cleared first, so the old target never blocks a new, higher lowest pay. Every refused field
// is named, in the page's order.
export function applyPage(
  current: PreferenceValues,
  input: Input,
): { ok: true; values: PreferenceValues } | { ok: false; fields: string[] } {
  let values: PreferenceValues = { ...current, compFloor: null, compTarget: null };
  const refused: string[] = [];
  for (const field of PAGE_FIELDS) {
    const raw = rawOf(input, field);
    const next = raw === null ? null : applyPreference(values, field, raw);
    if (next?.ok) values = next.value;
    else refused.push(field);
  }
  return refused.length > 0 ? { ok: false, fields: refused } : { ok: true, values };
}

const view = (p: PreferenceValues) => ({
  titles: p.titles,
  seniority: p.seniority,
  locations: p.locations,
  remote: p.remote,
  dealbreakers: p.dealbreakers,
  compFloor: p.compFloor,
  compTarget: p.compTarget,
  currency: p.currency,
});

// When the re-score pass throws: the error's class name only, never its message.
const RESCORE_ERROR = "northstar.settings_jobs.rescore_error";

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function jobPreferenceEndpoints(ports: JobPreferencePorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/jobs",
    auth: "session",
    input: z.object({}),
    // `set`: whether Paul has saved any yet; before that the page shows the starting values.
    output: z.object({ set: z.boolean(), values: Values }),
    handler: async () => {
      let current: Preferences | null;
      try {
        current = await ports.read();
      } catch {
        return unavailable;
      }
      return {
        ok: true,
        body: { set: current !== null, values: view(current ?? PREFERENCE_DEFAULTS) },
      };
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/settings/jobs",
    auth: "session",
    input: Input,
    // `rescored`: jobs re-scored for the change; null when nothing changed or scoring couldn't run.
    output: z.object({ saved: z.boolean(), rescored: z.number().int().nullable() }),
    handler: async (input, { span }) => {
      let current: Preferences | null;
      try {
        current = await ports.read();
      } catch {
        return unavailable;
      }
      const applied = applyPage(current ?? PREFERENCE_DEFAULTS, input);
      // The refused fields by name only (`invalid:titles,compTarget`), never a value.
      if (!applied.ok)
        return { ok: false, status: 400, error: `invalid:${applied.fields.join(",")}` };
      let result: SavePreferencesResult;
      try {
        result = await ports.save(applied.values);
      } catch {
        return unavailable;
      }
      if (result.status === "unchanged")
        return { ok: true, body: { saved: false, rescored: null } };
      // SRC-017: the change applies at once. A failed pass keeps the saved version: the next pass
      // (the worker's board poll, `jobs score`) re-scores it.
      let rescored: number | null;
      try {
        rescored = await ports.rescore(result.current);
      } catch (error) {
        span.setAttribute(RESCORE_ERROR, errorClassOf(error));
        rescored = null;
      }
      return { ok: true, body: { saved: true, rescored } };
    },
  });

  return [read, save];
}
