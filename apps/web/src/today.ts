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
