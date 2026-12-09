import { type LlmBudget, pausedPriorities, routeCap, type Spent } from "@northstar/llm";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Model spend on System Health (NS-219, RES-009, ADR-0021): today's and this month's spend against
// the caps, and the route priorities the gateway is holding back now, by the gateway's own rule
// (pausedPriorities), behind Paul's session. Since NS-362 slice 2 also each route's calls and spend
// and its own daily cap. bin.ts wires the caps and stored spend the gateway
// uses; tests fake them.

// One route's spend (packages/db's RouteSpend, by shape).
export type RouteSpendRow = {
  route: string;
  todayCalls: number;
  todayUsd: number;
  monthCalls: number;
  monthUsd: number;
};

export type SpendPorts = {
  caps: LlmBudget;
  spent: () => Promise<Spent>;
  // Each route's calls and spend today and this month (NS-362 slice 2).
  byRoute: () => Promise<RouteSpendRow[]>;
};

const RouteLine = z.object({
  route: z.string(),
  todayCalls: z.number().int().min(0),
  todayUsd: z.number(),
  monthCalls: z.number().int().min(0),
  monthUsd: z.number(),
  dailyCapUsd: z.number().nullable(),
  // At its own daily cap now, by the gateway's own rule (spendHold): held back until tomorrow.
  paused: z.boolean(),
});

// The routes with spend this month, then any route with its own cap and no spend yet (so a cap
// Paul set shows even before the route runs), each with its cap and whether it is held back.
function routeLines(rows: RouteSpendRow[], caps: LlmBudget): z.infer<typeof RouteLine>[] {
  const seen = new Set(rows.map((r) => r.route));
  const unspent = Object.keys(caps.routeDailyUsd ?? {})
    .filter((route) => !seen.has(route))
    .sort()
    .map((route) => ({ route, todayCalls: 0, todayUsd: 0, monthCalls: 0, monthUsd: 0 }));
  return [...rows, ...unspent].map((row) => {
    const cap = routeCap(caps, row.route);
    return { ...row, dailyCapUsd: cap, paused: cap !== null && row.todayUsd >= cap };
  });
}

const Paused = z.object({
  priority: z.enum(["low", "normal", "fresh"]),
  cap: z.enum(["daily", "monthly"]),
});

export function spendEndpoints(ports: SpendPorts): AnyEndpoint[] {
  const spend = endpoint({
    method: "GET",
    path: "/system/spend",
    auth: "session",
    input: z.object({}),
    output: z.object({
      todayUsd: z.number(),
      monthUsd: z.number(),
      dailyCapUsd: z.number().nullable(),
      monthlyCapUsd: z.number().nullable(),
      paused: z.array(Paused),
      // Null when the routes' spend couldn't be read: the totals still show (fail small), and the
      // page never says a route's own limit isn't holding it.
      routes: z.array(RouteLine).nullable(),
    }),
    handler: async () => {
      let spent: Spent;
      try {
        spent = await ports.spent();
      } catch {
        // Postgres down: the page says spend can't be read, never that nothing is paused.
        return { ok: false, status: 503, error: "unavailable" };
      }
      const rows = await ports.byRoute().catch(() => null);
      const caps = ports.caps;
      return {
        ok: true,
        body: {
          todayUsd: spent.todayUsd,
          monthUsd: spent.monthUsd,
          dailyCapUsd: caps.dailyUsd,
          monthlyCapUsd: caps.monthlyUsd,
          paused: pausedPriorities(spent, caps),
          routes: rows === null ? null : routeLines(rows, caps),
        },
      };
    },
  });
  return [spend];
}
