import type { CandidateId } from "@northstar/domain";
import { and, eq, gte, notInArray, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { llmSpend } from "./resilience-schema.js";

// LLM spend (NS-176 slice 2, RES-009, ADR-0021): the only writer of llm_spend, and the sums the
// spend cap reads. Route names and amounts only. No domain event per call: the llm.call span
// already carries the cost.

const ROUTE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MICRO = 1_000_000;

// Stores one reply's cost. A bad route name or amount is a bug in the caller, so it throws.
export async function recordLlmSpend(
  db: Db,
  input: { candidateId: CandidateId; route: string; costUsd: number },
): Promise<void> {
  if (!ROUTE.test(input.route) || input.route.length > 64)
    throw new Error("recordLlmSpend: bad route name");
  if (!Number.isFinite(input.costUsd) || input.costUsd < 0)
    throw new Error("recordLlmSpend: bad amount");
  await db.insert(llmSpend).values({
    candidateId: input.candidateId,
    route: input.route,
    costMicroUsd: Math.round(input.costUsd * MICRO),
  });
}

// Routes strangers call (NS-540, ADR-0086 item 6): the public preview. Their spend is recorded
// like any route's, but Paul's daily and monthly sums leave it out, so strangers can never push his
// spend to 80 % or 100 % and pause his own routes. Their own route cap still holds them.
export const STRANGER_ROUTES = ["career-dna-preview"] as const;

// Spend so far today and this month, in US dollars, by the UTC calendar of `now`, without the
// routes strangers call.
export async function readLlmSpend(
  db: Db,
  candidateId: CandidateId,
  now: Date,
): Promise<{ todayUsd: number; monthUsd: number }> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [row] = await db
    .select({
      today: sql<string>`coalesce(sum(${llmSpend.costMicroUsd}) filter (where ${llmSpend.spentAt} >= ${day}), 0)`,
      month: sql<string>`coalesce(sum(${llmSpend.costMicroUsd}), 0)`,
    })
    .from(llmSpend)
    .where(
      and(
        eq(llmSpend.candidateId, candidateId),
        gte(llmSpend.spentAt, month),
        notInArray(llmSpend.route, [...STRANGER_ROUTES]),
      ),
    );
  return {
    todayUsd: Number(row?.today ?? 0) / MICRO,
    monthUsd: Number(row?.month ?? 0) / MICRO,
  };
}

// How many replies one route was paid for today, by the UTC calendar of `now`: a caller's own
// daily cap on a route's model calls (NS-281 slice 3c-2: answer drafts), on what the gateway
// recorded. A call refused or held back costs nothing and isn't counted.
export async function countRouteCallsToday(
  db: Db,
  candidateId: CandidateId,
  route: string,
  now: Date,
): Promise<number> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [row] = await db
    .select({ n: sql<string>`count(*)` })
    .from(llmSpend)
    .where(
      and(
        eq(llmSpend.candidateId, candidateId),
        eq(llmSpend.route, route),
        gte(llmSpend.spentAt, day),
      ),
    );
  return Number(row?.n ?? 0);
}

// One route's spend so far today, in US dollars, by the UTC calendar of `now` (NS-362 slice 2):
// what a route's own daily cap is checked against.
export async function readRouteSpendToday(
  db: Db,
  candidateId: CandidateId,
  route: string,
  now: Date,
): Promise<number> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [row] = await db
    .select({ usd: sql<string>`coalesce(sum(${llmSpend.costMicroUsd}), 0)` })
    .from(llmSpend)
    .where(
      and(
        eq(llmSpend.candidateId, candidateId),
        eq(llmSpend.route, route),
        gte(llmSpend.spentAt, day),
      ),
    );
  return Number(row?.usd ?? 0) / MICRO;
}

// Each route's paid calls and spend this month and today (NS-362 slice 2: Status's "AI help
// costs" card), by the UTC calendar of `now`, the dearest this month first. Routes with no spend
// this month aren't listed.
export type RouteSpend = {
  route: string;
  todayCalls: number;
  todayUsd: number;
  monthCalls: number;
  monthUsd: number;
};

export async function readLlmSpendByRoute(
  db: Db,
  candidateId: CandidateId,
  now: Date,
): Promise<RouteSpend[]> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await db
    .select({
      route: llmSpend.route,
      todayCalls: sql<string>`count(*) filter (where ${llmSpend.spentAt} >= ${day})`,
      today: sql<string>`coalesce(sum(${llmSpend.costMicroUsd}) filter (where ${llmSpend.spentAt} >= ${day}), 0)`,
      monthCalls: sql<string>`count(*)`,
      month: sql<string>`coalesce(sum(${llmSpend.costMicroUsd}), 0)`,
    })
    .from(llmSpend)
    .where(and(eq(llmSpend.candidateId, candidateId), gte(llmSpend.spentAt, month)))
    .groupBy(llmSpend.route)
    .orderBy(sql`sum(${llmSpend.costMicroUsd}) desc`, llmSpend.route);
  return rows.map((r) => ({
    route: r.route,
    todayCalls: Number(r.todayCalls),
    todayUsd: Number(r.today) / MICRO,
    monthCalls: Number(r.monthCalls),
    monthUsd: Number(r.month) / MICRO,
  }));
}

// The spend meter the LLM gateway takes (packages/llm's SpendMeter, by shape: this package can't
// import it), on the stored spend. `candidate` is a function so an entry point that finds its
// candidate lazily (the API) can pass its lookup.
export function dbSpendMeter(
  db: Db,
  candidate: () => CandidateId | Promise<CandidateId>,
): {
  spent: () => Promise<{ todayUsd: number; monthUsd: number }>;
  record: (route: string, costUsd: number) => Promise<void>;
  routeSpentToday: (route: string) => Promise<number>;
} {
  return {
    spent: async () => readLlmSpend(db, await candidate(), new Date()),
    routeSpentToday: async (route) => readRouteSpendToday(db, await candidate(), route, new Date()),
    record: async (route, costUsd) =>
      recordLlmSpend(db, { candidateId: await candidate(), route, costUsd }),
  };
}
