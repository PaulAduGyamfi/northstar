import type { IconName } from "./icons";

// The finished Today (NS-340, issue 661): plain helpers behind its pictures. Each picture is
// decoration only: the words beside it say the same, so a screen reader loses nothing. A working
// row's bar is NS-337's `ProgressBar` (`progressPercent` in `src/progress.ts`).

// The company's first letter for a row's round picture, from "Title at Company".
export function initialOf(title: string): string {
  const at = title.lastIndexOf(" at ");
  const company = (at < 0 ? title : title.slice(at + 4)).trim();
  return (company.match(/\p{L}|\p{N}/u)?.[0] ?? "?").toLocaleUpperCase("en-US");
}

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

// The funnel's stages as bar heights out of 100 for a small picture on the "Applications sent"
// tile: each stage against the largest. Empty when there is nothing to draw.
export function funnelBars(counts: number[]): number[] {
  const top = Math.max(0, ...counts);
  if (top === 0) return [];
  return counts.map((c) => Math.max(6, Math.round((Math.max(0, c) / top) * 100)));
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
