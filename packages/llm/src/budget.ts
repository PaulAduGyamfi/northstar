import { z } from "zod";

// The LLM spend cap (NS-176 slice 2, RES-009, ADR-0021): daily and monthly caps in US dollars, and
// the share of a cap each route priority may reach before it is held back. Low-priority work
// pauses first; fresh-job routes keep running past the cap up to a hard ceiling (SRC-013).

export type RoutePriority = "fresh" | "normal" | "low";

// `null` means no cap. `routeDailyUsd` (NS-362 slice 2) gives some routes their own daily cap
// beside the global ones, so one busy route can't spend the whole day's money; absent means none.
export type LlmBudget = {
  dailyUsd: number | null;
  monthlyUsd: number | null;
  routeDailyUsd?: Readonly<Record<string, number>>;
};

// What has been spent so far, in US dollars, by UTC day and month.
export type Spent = { todayUsd: number; monthUsd: number };

// Where spend is read and recorded (packages/db's llm_spend, wired by each entry point).
export type SpendMeter = {
  spent: () => Promise<Spent>;
  record: (route: string, costUsd: number) => Promise<void>;
  // One route's spend so far today (NS-362 slice 2). Needed only when that route has its own cap:
  // a meter without it holds such a route back (fail safe).
  routeSpentToday?: (route: string) => Promise<number>;
};

// Why the spend cap holds a call back: a global cap, the route's own daily cap, or spend that
// couldn't be read or recorded.
export type BudgetHold = "daily" | "monthly" | "route_daily" | "unknown" | "unrecorded";

// The share of a cap at which each priority is held back (ADR-0021).
export const HOLD_AT: Readonly<Record<RoutePriority, number>> = {
  low: 0.8,
  normal: 1,
  fresh: 1.25,
};

// Which cap holds this priority back now, or null when it may run.
export function budgetHold(
  spent: Spent,
  caps: LlmBudget,
  priority: RoutePriority,
): "daily" | "monthly" | null {
  const share = HOLD_AT[priority];
  if (caps.dailyUsd !== null && spent.todayUsd >= caps.dailyUsd * share) return "daily";
  if (caps.monthlyUsd !== null && spent.monthUsd >= caps.monthlyUsd * share) return "monthly";
  return null;
}

// The route's own daily cap, or null when it has none.
export function routeCap(caps: LlmBudget, route: string): number | null {
  const own = caps.routeDailyUsd;
  return own !== undefined && Object.hasOwn(own, route) ? (own[route] ?? null) : null;
}

// Whether any cap applies to this route, so spend must be read before it runs.
export function isCapped(caps: LlmBudget, route: string): boolean {
  return caps.dailyUsd !== null || caps.monthlyUsd !== null || routeCap(caps, route) !== null;
}

// Which cap holds this call back now, or null when it may run: the global caps by the route's
// priority first, then the route's own daily cap, which holds at 100 % whatever the priority (it
// is the route's own limit, not a share of everyone's). Throws when spend can't be read; the
// caller holds the call back then.
export async function spendHold(
  caps: LlmBudget,
  meter: SpendMeter,
  route: string,
  priority: RoutePriority,
): Promise<"daily" | "monthly" | "route_daily" | null> {
  if (caps.dailyUsd !== null || caps.monthlyUsd !== null) {
    const global = budgetHold(await meter.spent(), caps, priority);
    if (global !== null) return global;
  }
  const own = routeCap(caps, route);
  if (own === null) return null;
  if (!meter.routeSpentToday) throw new Error("spend meter can't read a route's spend");
  return (await meter.routeSpentToday(route)) >= own ? "route_daily" : null;
}

// Every priority held back now, with the cap that holds it, lowest first (NS-219: what System
// Health shows). The same rule as the gateway's, so the page can't disagree with what runs.
export function pausedPriorities(
  spent: Spent,
  caps: LlmBudget,
): { priority: RoutePriority; cap: "daily" | "monthly" }[] {
  const order: RoutePriority[] = ["low", "normal", "fresh"];
  return order.flatMap((priority) => {
    const cap = budgetHold(spent, caps, priority);
    return cap === null ? [] : [{ priority, cap }];
  });
}

// An optional positive amount of dollars, from text.
const Cap = z
  .string()
  .regex(/^\d{1,6}(\.\d{1,2})?$/)
  .transform(Number)
  .refine((n) => n > 0)
  .optional();

const Settings = z.object({ LLM_DAILY_CAP_USD: Cap, LLM_MONTHLY_CAP_USD: Cap });

// A route's name, as the gateway records it (packages/db's llm_spend keeps the same rule).
const ROUTE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// At most this many routes may have their own cap: more than every route there is.
const MAX_ROUTE_CAPS = 32;

// `route=dollars` pairs split by commas ("mail-classify=2,answer-draft=0.50"), each route once.
// Null when the text isn't that.
function parseRouteCaps(text: string): Record<string, number> | null {
  const caps: Record<string, number> = {};
  const pairs = text.split(",");
  if (pairs.length > MAX_ROUTE_CAPS) return null;
  for (const pair of pairs) {
    const [route = "", usd = "", extra] = pair.trim().split("=");
    if (extra !== undefined || !ROUTE_NAME.test(route) || route.length > 64) return null;
    if (Object.hasOwn(caps, route)) return null;
    const amount = Cap.safeParse(usd);
    if (!amount.success || amount.data === undefined) return null;
    caps[route] = amount.data;
  }
  return caps;
}

// The one place the caps are read. Entry points pass their settings in; app code never reads the
// process environment (AGENTS.md). A bad value names the setting, never its value.
export function loadLlmBudget(settings: Record<string, string | undefined>): LlmBudget {
  const parsed = Settings.safeParse({
    LLM_DAILY_CAP_USD: settings.LLM_DAILY_CAP_USD || undefined,
    LLM_MONTHLY_CAP_USD: settings.LLM_MONTHLY_CAP_USD || undefined,
  });
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(", ");
    throw new Error(`${names}: a positive amount of US dollars, like 5 or 12.50`);
  }
  const budget: LlmBudget = {
    dailyUsd: parsed.data.LLM_DAILY_CAP_USD ?? null,
    monthlyUsd: parsed.data.LLM_MONTHLY_CAP_USD ?? null,
  };
  const routeText = settings.LLM_ROUTE_DAILY_CAPS_USD?.trim();
  if (!routeText) return budget;
  const routes = parseRouteCaps(routeText);
  if (routes === null) {
    throw new Error(
      "LLM_ROUTE_DAILY_CAPS_USD: route=dollars pairs split by commas, each route once, like mail-classify=2,answer-draft=0.50",
    );
  }
  return { ...budget, routeDailyUsd: routes };
}
