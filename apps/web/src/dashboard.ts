import type { IconName } from "./icons";

// Plain helpers behind Activity's pictures (NS-340, issue 661). Each picture is decoration only:
// the words beside it say the same, so a screen reader loses nothing.

// The picture beside a line in the activity, by the kind of thing that happened.
const KIND_ICONS: [prefix: string, icon: IconName][] = [
  ["dead_letter", "alert"],
  ["push.not_delivered", "alert"],
  ["approval.", "check"],
  ["application.", "send"],
  ["submission.", "send"],
  ["handoff.", "hand"],
  ["mail.", "inbox"],
  ["recruiter.", "inbox"],
  ["reply.", "inbox"],
  ["interview.", "calendar"],
  ["calendar.", "calendar"],
  ["job.", "briefcase"],
  ["source.", "briefcase"],
  ["features.", "gear"],
  ["alerts.", "gear"],
  ["kill_switch", "gear"],
];

export function kindIcon(type: string, group?: "job" | "settings"): IconName {
  if (group === "job") return "briefcase";
  if (group === "settings") return "gear";
  return KIND_ICONS.find(([prefix]) => type.startsWith(prefix))?.[1] ?? "sparkle";
}

// A day chip's two parts, in the browser's own time zone: the day of the month and the short
// weekday ("6", "Sun").
export function dayChip(iso: string, zone?: string): { day: string; weekday: string } {
  const when = new Date(iso);
  return {
    day: when.toLocaleDateString("en-US", { timeZone: zone, day: "numeric" }),
    weekday: when.toLocaleDateString("en-US", { timeZone: zone, weekday: "short" }),
  };
}
