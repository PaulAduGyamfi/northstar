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
