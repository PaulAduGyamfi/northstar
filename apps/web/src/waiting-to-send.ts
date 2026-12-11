import { z } from "zod";

// "Approved, waiting to send" (NS-384 slice 2, #805) on Status and Activity, from the API's
// GET /system/waiting-to-send: approved applications that can't go out now, why, and the one
// place that fixes it. A reason the page doesn't know shows the count with no link.

export const WaitingBody = z.object({
  count: z.number(),
  why: z.string().nullable(),
});
export type Waiting = z.infer<typeof WaitingBody>;

export type WaitingView = {
  // "Approved, waiting to send: 3", the count as a number so it reads at a glance.
  line: string;
  // Why, in a sentence, or null for a reason the page can't name.
  meaning: string | null;
  link: { href: string; text: string } | null;
};

const FEATURES = { href: "/settings/features", text: "Go to What Northstar does for you" };

// Each reason the API names, in words. The pause names its switch ("Sending applications", as
// the Pause or resume list calls it) and links to where Paul turned it off.
const REASONS: Record<string, { meaning: string; link: WaitingView["link"] }> = {
  paused: {
    meaning: "You paused Sending applications. They go out once you resume it.",
    link: { href: "/health#pause-or-resume", text: "Go to Pause or resume" },
  },
  sending_off: {
    // The setting's own name (NS-432): "Sending applications" is the pause switch only.
    meaning: "Send applications you approved is turned off. They go out once you turn it on.",
    link: FEATURES,
  },
  // The browser isn't running or ready: a setting can't fix that, Status says what's wrong.
  browser: {
    meaning: "Sending is on, but Northstar's browser isn't ready. They go out once it is.",
    link: { href: "/health", text: "Go to Status" },
  },
};

// Nothing while no approved application waits, or the read failed: an unread count is never
// shown as a problem or as none.
// `here` is the page showing it: a link to that same page is left off (Status already shows why).
export function waitingView(
  read: { kind: string; body?: Waiting },
  here = "/",
): WaitingView | null {
  if (read.kind !== "ok" || !read.body || read.body.count <= 0) return null;
  const why = read.body.why;
  // Own keys only, so a code like "constructor" never reads an inherited property.
  const reason = why !== null && Object.hasOwn(REASONS, why) ? REASONS[why] : undefined;
  return {
    line: `Approved, waiting to send: ${read.body.count}`,
    meaning: reason?.meaning ?? null,
    link: reason?.link && reason.link.href !== here ? reason.link : null,
  };
}
