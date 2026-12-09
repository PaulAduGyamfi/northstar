import type { z } from "zod";
import { type FeaturesBody, PRESET_WORDS, presetInUse } from "./feature-settings";
import type { JobPreferencesBody } from "./job-settings";
import type { SendForMeBody } from "./send-for-me";
import { SETTINGS_GROUPS, type SettingsPage } from "./settings-index";

// Account (NS-366, issue 746): Paul's agent settings in one place, each row saying where it stands
// now (from the API) and linking to the page that changes it, then the rest of Settings. Nothing
// is changed here. A setting that couldn't be read says so (null in, CANT_READ out), never a guess;
// the page then shows the shared `Unreadable` notice with Try again (NS-328 slice 4c).

export const CANT_READ = "Not known right now";

type Features = z.infer<typeof FeaturesBody>;
type SendForMe = z.infer<typeof SendForMeBody>;
type JobPrefs = z.infer<typeof JobPreferencesBody>;

// The preset in use (NS-351), or Paul's own mix.
export function presetSummary(features: Features | null): string {
  if (!features) return CANT_READ;
  const inUse = presetInUse(features.preset);
  return inUse === null ? "Your own mix" : PRESET_WORDS[inUse].title;
}

// Whether a rule sends applications for Paul, and its daily limit when it has one.
export function sendSummary(send: SendForMe | null): string {
  if (!send) return CANT_READ;
  if (!send.on) return "Off: each one waits for your OK";
  const max = send.rule?.maxPerDay ?? null;
  return max === null ? "On" : `On, up to ${max} a day`;
}

// The job titles Paul asked for, the first two by name.
export function jobsSummary(prefs: JobPrefs | null): string {
  if (!prefs) return CANT_READ;
  const titles = prefs.values.titles;
  if (!prefs.set || titles.length === 0) return "Not set yet";
  const shown = titles.slice(0, 2).join(", ");
  return titles.length > 2 ? `${shown} and ${titles.length - 2} more` : shown;
}

export function resumeSummary(added: boolean | null): string {
  if (added === null) return CANT_READ;
  return added ? "Added" : "Not added yet";
}

// The most new applications Northstar gets ready in a day (the `queue_daily_cap` setting).
export function limitSummary(features: Features | null): string {
  if (!features) return CANT_READ;
  const cap = features.features.find((f) => f.key === "queue_daily_cap");
  return cap && cap.kind === "count" ? `Up to ${cap.value} new a day` : CANT_READ;
}

// The agent rows, in order: the page each opens and its name. The page draws them with their
// icons and summaries; "Everything else" leaves these pages out, so each is listed once.
export const AGENT_ROWS = [
  { key: "preset", href: "/settings/features", title: "How much Northstar does" },
  { key: "send", href: "/settings/send-for-me", title: "Send applications for me" },
  { key: "jobs", href: "/settings/jobs", title: "What jobs you want" },
  { key: "resume", href: "/settings/resume", title: "Your resume" },
  { key: "limit", href: "/settings/features", title: "Daily limit" },
] as const;
export type AgentRowKey = (typeof AGENT_ROWS)[number]["key"];
export const AGENT_PAGES: readonly string[] = [...new Set(AGENT_ROWS.map((r) => r.href))];

// The rest of Settings, in its own groups, without the pages the agent rows already open.
export function otherSettings(): { heading: string; pages: SettingsPage[] }[] {
  return SETTINGS_GROUPS.map((group) => ({
    heading: group.heading,
    pages: group.pages.filter((p) => !AGENT_PAGES.includes(p.href)),
  })).filter((group) => group.pages.length > 0);
}
