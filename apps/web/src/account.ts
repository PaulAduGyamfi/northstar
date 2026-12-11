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

// Sending, in one line (#574 item 8): whether a rule sends applications for Paul and its daily
// limit, then how many new ones Northstar gets ready a day (the `queue_daily_cap` setting). Two
// limits side by side read as one, so each says what it counts. The row opens the page whose Turn
// off stops it. A part that couldn't be read is left out; both unread says CANT_READ.
export function sendSummary(send: SendForMe | null, features: Features | null): string {
  const ready = readyPart(features);
  if (!send) return ready ?? CANT_READ;
  const max = send.rule?.maxPerDay ?? null;
  const sending = !send.on
    ? "Off: each one waits for your OK."
    : max === null
      ? "On: sends what your rule allows."
      : `On: sends up to ${max} a day.`;
  // Said last, so the way to stop it is the line's last word.
  const stop = send.on ? "Open it to turn it off." : null;
  return [sending, ready, stop].filter((part): part is string => part !== null).join(" ");
}

// How many new applications Northstar gets ready in a day, or null when it can't be read. Short,
// so the whole line fits the row's two lines on a phone.
function readyPart(features: Features | null): string | null {
  const cap = features?.features.find((f) => f.key === "queue_daily_cap");
  return cap && cap.kind === "count" ? `Gets up to ${cap.value} ready a day.` : null;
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

// The agent rows, in order: the page each opens and its name. The page draws them with their
// icons and summaries; "Everything else" leaves these pages out, so each is listed once.
export const AGENT_ROWS = [
  { key: "preset", href: "/settings/features", title: "How much Northstar does" },
  // "Sending applications" is only the auto_apply switch's name (NS-432): this row is the rule.
  { key: "send", href: "/settings/send-for-me", title: "Sending without asking" },
  { key: "jobs", href: "/settings/jobs", title: "What jobs you want" },
  { key: "resume", href: "/settings/resume", title: "Your resume" },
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
