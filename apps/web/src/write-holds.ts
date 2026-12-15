import type { GoogleState } from "./google-connect";
import { agoWords, type Loops } from "./loops";
import { type HealthView, switchList } from "./system";

export type WriteContext = "mail" | "calendar" | "all";

// Only effective, still unwritten approvals are counted by the same readers the
// two Google writers use. Neither read access nor the sending browser runs them.
export function writeHolds(
  writes: GoogleState | null,
  health: HealthView | null,
  loops: Loops | null,
  context: WriteContext,
) {
  const replies = context === "calendar" ? 0 : (writes?.waiting?.replies ?? 0);
  const plans = context === "mail" ? 0 : (writes?.waiting?.plans ?? 0);
  const total = replies + plans;
  const waiting = [
    replies ? `${replies} approved ${replies === 1 ? "reply" : "replies"}` : "",
    plans ? `${plans} approved prep ${plans === 1 ? "plan" : "plans"}` : "",
  ]
    .filter(Boolean)
    .join(" and ");
  const relevant = new Set([
    "google_writes",
    ...(replies ? ["gmail_drafts"] : []),
    ...(plans ? ["calendar_writes"] : []),
  ]);
  const paused =
    total && health ? switchList(health).filter((s) => !s.on && relevant.has(s.subsystem)) : [];
  const access = total > 0 && writes?.status !== "connected";
  const lines: string[] = [];
  const background = health?.subsystems.find(
    (s) => s.kind === "worker" && s.subsystem === "worker:pipeline",
  );
  if (total > 0) {
    if (access) lines.push("Allow Google to save drafts and prep time.");
    if (paused.length) lines.push("Saving is paused. Choose Resume to continue.");
    if (background?.health === "down")
      lines.push("Background work has stopped. Restart Northstar on your computer.");
    else if (!background)
      lines.push("Northstar couldn’t confirm whether background work is running.");
    else if (!access && !paused.some((p) => p.subsystem === "google_writes")) {
      for (const [count, key, control, name] of [
        [replies, "gmail_drafts", "gmail_drafts", "Gmail drafts"],
        [plans, "prep_writes", "calendar_writes", "Calendar prep"],
      ] as const) {
        if (!count || paused.some((p) => p.subsystem === control)) continue;
        const loop = loops?.loops.find((l) => l.key === key);
        const pass = loop?.lastPass;
        if (!loop || !pass) lines.push(`${name} has no recent check to show.`);
        else if (pass.outcome === "failed") lines.push(`${name} failed to save on the last try.`);
        else if (pass.outcome === "off")
          lines.push(`${name} was off at the last check, ${agoWords(pass.minutesAgo)}.`);
        else if (pass.minutesAgo > loop.everyMinutes * 2)
          lines.push(`${name} last ran ${agoWords(pass.minutesAgo)}.`);
      }
    }
  }
  return { waiting, paused, lines, access, stopped: background?.health === "down" };
}
