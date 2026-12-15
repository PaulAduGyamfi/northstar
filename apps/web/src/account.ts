import type { z } from "zod";
import { type FeaturesBody, PRESET_WORDS, presetInUse } from "./feature-settings";
import type { JobPreferencesBody } from "./job-settings";
import type { SendForMeBody } from "./send-for-me";

// Account shortcuts and their read-only summaries. A missing read gets a neutral label
// and the page offers Try again. A missing answer never implies that a rule is off.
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
    ? "Strong matches rule off. Other rules may still send."
    : max === null
      ? "Strong matches rule on."
      : `Strong matches rule sends up to ${max} a day.`;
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

// This flag covers the two work eligibility questions, not every saved form answer.
export function answersSummary(saved: boolean | null): string {
  if (saved === null) return CANT_READ;
  return saved ? "Work and visa answers saved" : "Add work and visa answers";
}

export const ACCOUNT_SHORTCUTS = [
  { key: "resume", href: "/settings/resume", title: "Resume" },
  { key: "jobs", href: "/settings/jobs", title: "Job preferences" },
  { key: "answers", href: "/settings/answers", title: "Application answers" },
  { key: "preset", href: "/settings/features", title: "Automation" },
] as const;
export type ShortcutKey = (typeof ACCOUNT_SHORTCUTS)[number]["key"];
