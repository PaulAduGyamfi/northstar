import { type SetupItem, setupDestination } from "./setup";
import { inGuide } from "./setup-guide";

// Activity's plain rules kept from Today (NS-328; NS-366 removed the old dashboard's greeting,
// number tiles and funnel picture): the one next step, the line under it, the line when something
// needs a look, and a coming day in words.

// Today's one main button (NS-328 slice 4, #574): the single next step that matters most, so a
// first look at the page answers "what should I do?". Setting up comes first, then applications a
// check stopped (only Paul can finish them), then what waits for his OK, then finding jobs.
export type TodayMain = { label: string; href: string };

// A broken Gmail and Calendar sign-in's own button (NS-360), straight to the page that fixes it,
// and why, said under it in "Needs your attention".
const RECONNECT_GOOGLE: TodayMain = {
  label: "Reconnect Gmail and Calendar",
  href: "/settings/google",
};
export const RECONNECT_WHY =
  "Google stopped letting Northstar read your Gmail and Calendar. New email and interviews wait for you.";

// Sending is on but has no browser (NS-360 slice 2): Status says what to set up.
const SET_UP_SENDING: TodayMain = { label: "Set up sending", href: "/health" };
export const SET_UP_SENDING_WHY = `Sending is on, but Northstar has no browser to send with. See ${inGuide("turningOn")}.`;

// The line under the main button in "Needs your attention": who waits for an OK, or why
// reconnecting is next; null when the label says enough.
export function mainNote(main: TodayMain, firstWaiting: string | null): string | null {
  if (main.href === RECONNECT_GOOGLE.href) return RECONNECT_WHY;
  if (main.href === SET_UP_SENDING.href && main.label === SET_UP_SENDING.label)
    return SET_UP_SENDING_WHY;
  if (main.href === "/approvals") return firstWaiting;
  return null;
}

export function todayMain(
  setupLeft: number | null,
  handsWaiting: number | null,
  waiting: number | null,
  // The first thing left to set up, by its checklist key (NS-360): a broken Gmail and Calendar
  // sign-in gets its own button, straight to the page that fixes it.
  firstSetup: SetupItem["key"] | null = null,
  // Sending is on but can send nothing: no browser is set up (NS-360 slice 2, Status's `setup`
  // part down). Approving more would only add to what can't go out.
  sendingBlocked = false,
): TodayMain {
  if (setupLeft !== null && setupLeft > 0) {
    if (firstSetup === "googleWorking") return RECONNECT_GOOGLE;
    return { label: "Finish setting up", href: setupDestination(firstSetup) };
  }
  if (sendingBlocked) return SET_UP_SENDING;
  if (handsWaiting !== null && handsWaiting > 0) {
    return {
      label:
        handsWaiting === 1
          ? "Finish 1 application yourself"
          : `Finish ${handsWaiting} applications yourself`,
      href: "#needs-your-hands",
    };
  }
  if (waiting !== null && waiting > 0) {
    // Named as To approve's items (#574 item 2), so it never reads as Activity's "Needs you"
    // count of applications: To approve also holds answers, replies and prep times.
    return {
      label:
        waiting === 1 ? "Review 1 item in To approve" : `Review ${waiting} items in To approve`,
      href: "/approvals",
    };
  }
  return { label: "Find jobs", href: "/jobs" };
}

// Said under "Northstar is running." when something needs a look (NS-328), so a problem never hides
// behind a calm line; null when nothing does.
// The count is Status's own (`statusView(...).needs`) plus the items stuck under "Needs your
// attention", so nothing Paul has to act on is left out.
export function problemLine(needLook: number | null): string | null {
  if (needLook === null || needLook === 0) return null;
  return needLook === 1 ? "One thing needs a look." : `${needLook} things need a look.`;
}

// A day in the coming week as people say it: Today, Tomorrow, else the weekday ("Thursday").
export function scheduleDay(iso: string, now: Date, zone?: string): string {
  const key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: zone });
  const when = new Date(iso);
  if (key(when) === key(now)) return "Today";
  // The next calendar day, counted on the date itself, so a clock change never skips it.
  const [y, m, d] = key(now).split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + 1))
    .toISOString()
    .slice(0, 10);
  if (key(when) === tomorrow) return "Tomorrow";
  return when.toLocaleDateString("en-US", { timeZone: zone, weekday: "long" });
}
