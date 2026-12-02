import type { ApiResult } from "./system";

// Today's counts of what needs Paul (NS-207, DSH-003): each links to its page. A count comes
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

export function todayMain(
  setupLeft: number | null,
  handsWaiting: number | null,
  waiting: number | null,
): TodayMain {
  if (setupLeft !== null && setupLeft > 0)
    return { label: "Finish setting up", href: "#get-started" };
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
  return "Nothing needs you right now. Northstar keeps looking for new jobs.";
}

// Today's number tiles (NS-328 slice 4d): the Queue's count from todayCounts (so Today and the
// Queue always agree), then two from the metrics report My applications shows, each with what it
// counts in words (UX-014). One that can't be read says so, never 0.
export type TodayTile = { label: string; value: string; about: string; href: string };

type Funnel = { funnel: { stage: string; count: number }[] };

const stageCount = (metrics: ApiResult<Funnel>, stage: string): string =>
  metrics.kind === "ok"
    ? String(metrics.body.funnel.find((s) => s.stage === stage)?.count ?? 0)
    : UNREADABLE;

export function todayTiles(
  approvals: ApiResult<{ items: unknown[] }>,
  handoffs: ApiResult<{ items: unknown[] }>,
  metrics: ApiResult<Funnel>,
): TodayTile[] {
  const waiting = todayCounts(approvals, handoffs)[0];
  return [
    {
      label: waiting?.label ?? "Waiting for your OK",
      value: waiting?.value ?? UNREADABLE,
      about: "Northstar made these. They wait for your yes.",
      href: "/approvals",
    },
    {
      label: "Applications sent",
      value: stageCount(metrics, "applied"),
      about: "Every application that went out.",
      href: "/pipeline",
    },
    {
      label: "Companies wrote back",
      value: stageCount(metrics, "responded"),
      about: "Replies to applications you sent.",
      href: "/pipeline/metrics",
    },
  ];
}

// A day in the coming week as people say it: Today, Tomorrow, else the weekday ("Thursday").
export function scheduleDay(iso: string, now: Date, zone?: string): string {
  const key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: zone });
  const when = new Date(iso);
  if (key(when) === key(now)) return "Today";
  if (key(when) === key(new Date(now.getTime() + 24 * 60 * 60 * 1000))) return "Tomorrow";
  return when.toLocaleDateString("en-US", { timeZone: zone, weekday: "long" });
}
