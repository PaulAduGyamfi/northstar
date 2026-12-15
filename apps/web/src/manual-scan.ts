import { z } from "zod";

const count = z.number().int().nonnegative().optional();
const AlertScan = z.object({
  state: z.enum([
    "running",
    "done",
    "failed",
    "connect",
    "reconnect",
    "setup",
    "reads_paused",
    "feeds_paused",
  ]),
  checked: count,
  total: count,
  listings: count,
});
export type AlertScan = z.infer<typeof AlertScan>;

export const ManualStatus = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
  linkedin: AlertScan.optional(),
});
type ManualStatus = z.infer<typeof ManualStatus>;
export type ScanPhase = ManualStatus["state"] | "starting" | "unavailable";

// The API remembers the last outcome indefinitely. Announce it once, only
// to a page that actually observed this scan, then return to the schedule.
export function scanPhase(wasRunning: boolean, next: ManualStatus["state"]): ScanPhase {
  return wasRunning || next === "running" ? next : "idle";
}

export function scanUpdate(wasRunning: boolean, status: ManualStatus) {
  const phase = scanPhase(wasRunning, status.state);
  return {
    phase,
    linkedin: phase === "idle" ? undefined : status.linkedin,
    // The Gmail import can succeed even when no boards were checked.
    finished: wasRunning && phase !== "running",
  };
}

type Detail = { detail: string; link?: { href: string; label: string } };
const settings = { href: "/settings/google", label: "Google settings" };
const switches = { href: "/health#pause-or-resume", label: "Pause or resume" };
export const alertHelp = {
  setup: { detail: "Set up Google access to read new job alerts.", link: settings },
  connect: { detail: "Connect Gmail to read new job alerts.", link: settings },
  reconnect: { detail: "Reconnect Gmail to resume reading job alerts.", link: settings },
  reads_paused: { detail: "Gmail checks are paused.", link: switches },
  feeds_paused: { detail: "Job feeds are paused.", link: switches },
};

export function alertMessage({ state, checked, total, listings }: AlertScan): Detail {
  switch (state) {
    case "running":
      return {
        detail:
          checked !== undefined && total
            ? `Gmail · ${checked} of ${total} LinkedIn emails checked`
            : "Checking Gmail for LinkedIn alerts from the past 30 days.",
      };
    case "done":
      if (total === 0 && !listings) {
        return { detail: "No LinkedIn alerts found in Gmail in the past 30 days." };
      }
      if (total === undefined || listings === undefined) {
        return { detail: "Gmail checked for LinkedIn alerts from the past 30 days." };
      }
      return {
        detail: `Gmail · ${total} LinkedIn ${total === 1 ? "email" : "emails"} checked · ${listings} ${listings === 1 ? "listing" : "listings"} in 30 days`,
      };
    case "failed":
      return {
        detail: "Gmail check failed. Try again.",
        link: { href: "/health", label: "Open Status" },
      };
    default:
      return alertHelp[state];
  }
}
