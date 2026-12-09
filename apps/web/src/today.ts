import { funnelBars } from "./dashboard";
import type { IconName } from "./icons";
import { STAGE_WORDS } from "./metrics";
import type { SetupItem } from "./setup";
import { inGuide } from "./setup-guide";
import type { ApiResult } from "./system";

// Today's counts of what needs Paul (NS-207, DSH-003; the first two tiles since NS-328 4d): each
// links to its page. A count comes
// from the same list its page shows, so the two always agree. A count that can't be read says
// so, never 0. What isn't built yet (interviews, follow-ups, growth blocks) isn't listed (NS-296):
// a row that can only say "not set up yet" is clutter. Each comes back with its feature.

export type TodayCount = {
  label: string;
  // Where the count leads, or null while there's nothing to open.
  href: string | null;
  value: string;
};

const UNREADABLE = "can't be read right now";

const countOf = (list: ApiResult<{ items: unknown[] }>): string =>
  list.kind === "ok" ? String(list.body.items.length) : UNREADABLE;

export function todayCounts(
  approvals: ApiResult<{ items: unknown[] }>,
  handoffs: ApiResult<{ items: unknown[] }>,
): TodayCount[] {
  return [
    { label: "Waiting for your OK", href: "/approvals", value: countOf(approvals) },
    {
      label: "Needs your hands",
      // The card is on Today only while there is something in it.
      href: handoffs.kind === "ok" && handoffs.body.items.length > 0 ? "#needs-your-hands" : null,
      value: countOf(handoffs),
    },
  ];
}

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
    return { label: "Finish setting up", href: "#get-started" };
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
    return { label: `Review ${waiting} waiting for your OK`, href: "/approvals" };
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

// The greeting at the top of Today (NS-328 slice 4d), by the hour in Paul's own time zone. Worked
// out in the browser only, so the server's render never disagrees with it.
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

// The "Up next" card's sentence above its one button: why that button is the next step.
export function upNextLine(main: TodayMain, firstWaiting: string | null): string {
  if (main.href === "#get-started")
    return "Northstar needs a few details before it can apply for you.";
  if (main.href === "#needs-your-hands")
    return "A check only you can pass stopped an application. Finish it on the job site.";
  if (main.href === "/approvals")
    return firstWaiting
      ? `${firstWaiting} is waiting for your OK. Nothing is sent until you approve.`
      : "Something is waiting for your OK. Nothing is sent until you approve.";
  return "Nothing needs you right now.";
}

// Today's number tiles (NS-328 slice 4d): what needs Paul, from todayCounts (so Today and each
// page always agree), then the applications sent from the metrics report My applications shows,
// each with what it counts in words (UX-014). One that can't be read says so, never 0. Replies get
// a tile only once something records them (#224): a tile that can only say 0 would mislead.
export type TodayTile = {
  label: string;
  value: string;
  about: string;
  href: string | null;
  // The tile's picture and color (NS-340): decoration only, its label says the same.
  icon: IconName;
  accent: TileAccent;
  // A small funnel picture, a bar per stage with its words and count, or empty (NS-340).
  bars: FunnelBar[];
};

export type TileAccent = "action" | "hands" | "success";

// One stage of the funnel picture: its height out of 100 and what it shows ("Applied: 2").
export type FunnelBar = { height: number; label: string };

// Each tile's color by its label (NS-340).
const TILE_ACCENTS: Record<string, TileAccent> = {
  "Waiting for your OK": "action",
  "Needs your hands": "hands",
  "Applications sent": "success",
};

// Each tile's picture by its label (NS-340).
const TILE_ICONS: Record<string, IconName> = {
  "Waiting for your OK": "check",
  "Needs your hands": "hand",
  "Applications sent": "send",
};

type Funnel = { funnel: { stage: string; count: number }[] };

// Found, applied, heard back, interviewing, offer: each stage's bar with its words (NS-340).
export function funnelPicture(stages: Funnel["funnel"]): FunnelBar[] {
  const heights = funnelBars(stages.map((s) => s.count));
  return heights.map((height, i) => {
    const stage = stages[i];
    const words =
      stage && Object.hasOwn(STAGE_WORDS, stage.stage)
        ? STAGE_WORDS[stage.stage as keyof typeof STAGE_WORDS]
        : "Other";
    return { height, label: `${words}: ${stage?.count ?? 0}` };
  });
}

const ABOUT: Record<string, string> = {
  "Waiting for your OK": "Northstar made these. They wait for your yes.",
  "Needs your hands": "A check only you can pass stopped these.",
};

export function todayTiles(
  approvals: ApiResult<{ items: unknown[] }>,
  handoffs: ApiResult<{ items: unknown[] }>,
  metrics: ApiResult<Funnel>,
): TodayTile[] {
  return [
    ...todayCounts(approvals, handoffs).map((c) => ({
      ...c,
      about: ABOUT[c.label] ?? "",
      icon: TILE_ICONS[c.label] ?? "sparkle",
      accent: TILE_ACCENTS[c.label] ?? "action",
      bars: [],
    })),
    {
      label: "Applications sent",
      value:
        metrics.kind === "ok"
          ? String(metrics.body.funnel.find((s) => s.stage === "applied")?.count ?? 0)
          : UNREADABLE,
      about: "Every application that went out.",
      href: "/pipeline",
      icon: "send",
      accent: "success",
      // Found, applied, heard back, interviewing, offer: how far applications got (NS-340).
      bars: metrics.kind === "ok" ? funnelPicture(metrics.body.funnel) : [],
    },
  ];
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
