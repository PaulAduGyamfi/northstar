import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  budgetHold,
  isCapped,
  loadLlmBudget,
  pausedPriorities,
  routeCap,
  type SpendMeter,
  type Spent,
  spendHold,
} from "./budget.js";
import { createLlmGateway } from "./gateway.js";
import { describeHeldBack, HeldBack } from "./guard.js";
import { fakeClient } from "./test/fake-client.js";
import { fakeGuard } from "./test/fake-guard.js";
import { okMessage } from "./test/responses.js";
import { testRoute } from "./test/test-route.js";

// The LLM spend cap (NS-176 slice 2, RES-009, ADR-0021). Fakes only; no network.

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => {
  trace.disable();
});
beforeEach(() => {
  exporter.reset();
});
const spanAttrs = () => exporter.getFinishedSpans().find((s) => s.name === "llm.call")?.attributes;

const CAPS = { dailyUsd: 10, monthlyUsd: null };
const spent = (todayUsd: number, monthUsd = 0): Spent => ({ todayUsd, monthUsd });

describe("budgetHold", () => {
  it("holds low back at 80 %, normal at 100 % and fresh at 125 % of a cap", () => {
    const at = (usd: number) =>
      (["low", "normal", "fresh"] as const).map((p) => budgetHold(spent(usd), CAPS, p));
    expect([at(7.99), at(8), at(10), at(12.5)]).toEqual([
      [null, null, null],
      ["daily", null, null],
      ["daily", "daily", null],
      ["daily", "daily", "daily"],
    ]);
  });

  it("holds back on the monthly cap too", () => {
    expect(budgetHold(spent(0, 100), { dailyUsd: null, monthlyUsd: 100 }, "normal")).toBe(
      "monthly",
    );
  });

  it("holds nothing back with no cap set", () => {
    expect(budgetHold(spent(1e6, 1e6), { dailyUsd: null, monthlyUsd: null }, "low")).toBe(null);
  });
});

describe("loadLlmBudget", () => {
  it("reads both caps, and an unset or empty one as no cap", () => {
    expect([
      loadLlmBudget({ LLM_DAILY_CAP_USD: "5", LLM_MONTHLY_CAP_USD: "120.50" }),
      loadLlmBudget({ LLM_DAILY_CAP_USD: "" }),
    ]).toEqual([
      { dailyUsd: 5, monthlyUsd: 120.5 },
      { dailyUsd: null, monthlyUsd: null },
    ]);
  });

  it("names a bad setting, never its value", () => {
    expect(() => loadLlmBudget({ LLM_DAILY_CAP_USD: "-3", LLM_MONTHLY_CAP_USD: "lots" })).toThrow(
      "LLM_DAILY_CAP_USD, LLM_MONTHLY_CAP_USD: a positive amount of US dollars, like 5 or 12.50",
    );
  });
});

describe("loadLlmBudget's route caps (NS-362)", () => {
  it("reads route=dollars pairs, spaces around each pair allowed", () => {
    expect(
      loadLlmBudget({ LLM_ROUTE_DAILY_CAPS_USD: " mail-classify=2, answer-draft=0.50 " }),
    ).toEqual({
      dailyUsd: null,
      monthlyUsd: null,
      routeDailyUsd: { "mail-classify": 2, "answer-draft": 0.5 },
    });
  });

  it("reads an unset or empty setting as no route caps", () => {
    expect([loadLlmBudget({}), loadLlmBudget({ LLM_ROUTE_DAILY_CAPS_USD: "  " })]).toEqual([
      { dailyUsd: null, monthlyUsd: null },
      { dailyUsd: null, monthlyUsd: null },
    ]);
  });

  it("refuses a bad pair, a repeated route, a zero cap or a bad name, naming the setting only", () => {
    const bad = [
      "mail-classify",
      "mail-classify=2,mail-classify=3",
      "mail-classify=0",
      "Mail_Classify=2",
      "mail-classify=2=3",
      "mail-classify=-1",
      "mail-classify=2,",
      "constructor=2,constructor=2",
    ];
    for (const text of bad) {
      expect(() => loadLlmBudget({ LLM_ROUTE_DAILY_CAPS_USD: text })).toThrow(
        "LLM_ROUTE_DAILY_CAPS_USD: route=dollars pairs split by commas, each route once, like mail-classify=2,answer-draft=0.50",
      );
    }
  });
});

describe("routeCap and isCapped (NS-362)", () => {
  const caps = { dailyUsd: null, monthlyUsd: null, routeDailyUsd: { "mail-classify": 2 } };

  it("gives a route its own cap and every other route none, never Object's own keys", () => {
    expect([
      routeCap(caps, "mail-classify"),
      routeCap(caps, "answer-draft"),
      routeCap(caps, "toString"),
      routeCap({ dailyUsd: 1, monthlyUsd: null }, "mail-classify"),
    ]).toEqual([2, null, null, null]);
  });

  it("caps a route with its own cap, and every route under a global cap", () => {
    expect([
      isCapped(caps, "mail-classify"),
      isCapped(caps, "answer-draft"),
      isCapped({ dailyUsd: null, monthlyUsd: 5 }, "answer-draft"),
    ]).toEqual([true, false, true]);
  });
});

describe("spendHold (NS-362)", () => {
  const routeMeter = (today: Spent, routeUsd: number): SpendMeter & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      spent: async () => today,
      record: async () => undefined,
      routeSpentToday: async (route) => {
        asked.push(route);
        return routeUsd;
      },
    };
  };
  const caps = { dailyUsd: 10, monthlyUsd: null, routeDailyUsd: { "mail-classify": 2 } };

  it("holds a route at its own cap whatever its priority, and runs it below", async () => {
    expect([
      await spendHold(caps, routeMeter(spent(0), 1.99), "mail-classify", "fresh"),
      await spendHold(caps, routeMeter(spent(0), 2), "mail-classify", "fresh"),
    ]).toEqual([null, "route_daily"]);
  });

  it("names the global cap first when both hold", async () => {
    expect(await spendHold(caps, routeMeter(spent(10), 5), "mail-classify", "normal")).toBe(
      "daily",
    );
  });

  it("never reads a route's spend for a route without its own cap", async () => {
    const m = routeMeter(spent(0), 99);
    expect([await spendHold(caps, m, "answer-draft", "normal"), m.asked]).toEqual([null, []]);
  });

  it("throws when the meter can't read a capped route's spend", async () => {
    const m: SpendMeter = { spent: async () => spent(0), record: async () => undefined };
    await expect(spendHold(caps, m, "mail-classify", "normal")).rejects.toThrow(
      "spend meter can't read a route's spend",
    );
  });
});

function meter(now: Spent, fail: "spent" | "record" | null = null) {
  const recorded: [string, number][] = [];
  const m: SpendMeter = {
    spent: async () => {
      if (fail === "spent") throw new Error("database down");
      return now;
    },
    record: async (route, usd) => {
      if (fail === "record") throw new Error("database down");
      recorded.push([route, usd]);
    },
  };
  return { m, recorded };
}

const INPUT = { jobText: "Fully remote backend role at Example Corp." };

describe("the gateway with a budget", () => {
  it("records each reply's cost under the route's name", async () => {
    const { m, recorded } = meter(spent(0));
    const gateway = createLlmGateway({
      client: fakeClient([okMessage()]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    await gateway.call(testRoute, INPUT);
    expect(recorded.map(([route, usd]) => [route, usd > 0])).toEqual([["test-classify", true]]);
  });

  it("holds a normal route back at the cap without calling the model or the breaker", async () => {
    const client = fakeClient([okMessage()]);
    const guard = fakeGuard();
    const { m } = meter(spent(10));
    const gateway = createLlmGateway({
      client,
      now: () => 0,
      guard,
      budget: { caps: CAPS, meter: m },
    });
    const error = await gateway.call(testRoute, INPUT).catch((e: unknown) => e);
    expect([
      error instanceof HeldBack && [error.by, error.what, error.retryable],
      client.requests.length,
      guard.log,
    ]).toEqual([["budget", "daily", true], 0, []]);
  });

  it("lets a fresh route run past the cap", async () => {
    const { m } = meter(spent(11));
    const gateway = createLlmGateway({
      client: fakeClient([okMessage()]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    const outcome = await gateway.call({ ...testRoute, priority: "fresh" }, INPUT);
    expect(outcome.kind).toBe("Ok");
  });

  it("holds the call back when the meter can't be read", async () => {
    const client = fakeClient([okMessage()]);
    const { m } = meter(spent(0), "spent");
    const gateway = createLlmGateway({ client, now: () => 0, budget: { caps: CAPS, meter: m } });
    const error = await gateway.call(testRoute, INPUT).catch((e: unknown) => e);
    expect([error instanceof HeldBack && error.by, client.requests.length]).toEqual(["budget", 0]);
  });

  it("still returns the reply when recording its cost fails", async () => {
    const { m } = meter(spent(0), "record");
    const gateway = createLlmGateway({
      client: fakeClient([okMessage()]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    expect((await gateway.call(testRoute, INPUT)).kind).toBe("Ok");
  });

  it("holds the next call back until a cost that failed to record is written", async () => {
    let failing = true;
    const recorded: [string, number][] = [];
    const m: SpendMeter = {
      spent: async () => spent(0),
      record: async (route, usd) => {
        if (failing) throw new Error("database down");
        recorded.push([route, usd]);
      },
    };
    const client = fakeClient([okMessage(), okMessage()]);
    const gateway = createLlmGateway({ client, now: () => 0, budget: { caps: CAPS, meter: m } });
    await gateway.call(testRoute, INPUT);
    const held = await gateway.call(testRoute, INPUT).catch((e: unknown) => e);
    failing = false;
    const third = await gateway.call(testRoute, INPUT);
    expect([
      held instanceof HeldBack && held.what,
      third.kind,
      recorded.length,
      client.requests.length,
    ]).toEqual(["unrecorded", "Ok", 2, 2]);
  });

  it("meters an unpriced reply at the dearest known model's prices, never as free", async () => {
    const { m, recorded } = meter(spent(0));
    const gateway = createLlmGateway({
      client: fakeClient([okMessage({ model: "claude-unknown-9" })]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    await gateway.call(testRoute, INPUT);
    // The canned reply: 1,200 input, 300 output and 4,000 cache-read tokens at Opus 5.5 prices
    // (400, 2,000 and 20 cents per million) = 1,160,000 millionths of a cent = $0.0116.
    expect(recorded).toEqual([["test-classify", 0.0116]]);
  });

  it("holds a low route back at 80 % and a fresh one at 125 %, through the gateway", async () => {
    const run = async (usd: number, priority: "low" | "fresh") => {
      const { m } = meter(spent(usd));
      const gateway = createLlmGateway({
        client: fakeClient([okMessage()]),
        now: () => 0,
        budget: { caps: CAPS, meter: m },
      });
      return gateway.call({ ...testRoute, priority }, INPUT).then(
        (o) => o.kind,
        (e: unknown) => (e instanceof HeldBack ? e.by : "error"),
      );
    };
    expect([
      await run(7.9, "low"),
      await run(8, "low"),
      await run(12.4, "fresh"),
      await run(12.5, "fresh"),
    ]).toEqual(["Ok", "budget", "Ok", "budget"]);
  });

  it("marks a held call's span with the hold and the route's priority", async () => {
    const { m } = meter(spent(10));
    const gateway = createLlmGateway({
      client: fakeClient([okMessage()]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    await gateway.call(testRoute, INPUT).catch(() => undefined);
    const attrs = spanAttrs();
    expect([attrs?.["northstar.llm.held_by"], attrs?.["northstar.llm.priority"]]).toEqual([
      "budget",
      "normal",
    ]);
  });

  it("marks the span when a cost couldn't be recorded, and when the reply was unpriced", async () => {
    const { m } = meter(spent(0), "record");
    const gateway = createLlmGateway({
      client: fakeClient([okMessage({ model: "claude-unknown-9" })]),
      now: () => 0,
      budget: { caps: CAPS, meter: m },
    });
    await gateway.call(testRoute, INPUT);
    const attrs = spanAttrs();
    expect([
      attrs?.["northstar.llm.spend_record_failed"],
      attrs?.["northstar.llm.unpriced"],
    ]).toEqual([true, true]);
  });

  it("reads no spend and holds nothing back when no cap is set, but still records", async () => {
    const { m, recorded } = meter(spent(0), "spent");
    const gateway = createLlmGateway({
      client: fakeClient([okMessage()]),
      now: () => 0,
      budget: { caps: { dailyUsd: null, monthlyUsd: null }, meter: m },
    });
    expect([(await gateway.call(testRoute, INPUT)).kind, recorded.length]).toEqual(["Ok", 1]);
  });

  it("says plainly which cap held a route back, or that spend couldn't be read or recorded", () => {
    expect([
      describeHeldBack(new HeldBack("budget", "daily")),
      describeHeldBack(new HeldBack("budget", "unknown")),
      describeHeldBack(new HeldBack("budget", "unrecorded")),
    ]).toEqual([
      "the daily LLM spend cap is reached for this route",
      "LLM spend couldn't be read (is the database up?)",
      "earlier LLM spend couldn't be recorded (is the database up?)",
    ]);
  });
});

describe("the gateway with route caps (NS-362)", () => {
  const routeCaps = { dailyUsd: null, monthlyUsd: null, routeDailyUsd: { "test-classify": 1 } };
  const run = async (routeUsd: number, name = "test-classify", hasReader = true) => {
    const client = fakeClient([okMessage()]);
    const m: SpendMeter = {
      spent: async () => spent(0),
      record: async () => undefined,
      ...(hasReader ? { routeSpentToday: async () => routeUsd } : {}),
    };
    const gateway = createLlmGateway({
      client,
      now: () => 0,
      budget: { caps: routeCaps, meter: m },
    });
    const result = await gateway.call({ ...testRoute, name }, INPUT).then(
      (o) => o.kind,
      (e: unknown) => (e instanceof HeldBack ? `${e.by}:${e.what}` : "error"),
    );
    return [result, client.requests.length];
  };

  it("holds a route at its own daily cap without calling the model", async () => {
    expect(await run(1)).toEqual(["budget:route_daily", 0]);
  });

  it("runs that route below its cap, and another route past it", async () => {
    expect([await run(0.99), await run(5, "other-route")]).toEqual([
      ["Ok", 1],
      ["Ok", 1],
    ]);
  });

  it("holds a capped route back when the meter can't read a route's spend", async () => {
    expect(await run(0, "test-classify", false)).toEqual(["budget:unknown", 0]);
  });

  it("says plainly that a route's own cap held it back", () => {
    expect(describeHeldBack(new HeldBack("budget", "route_daily"))).toBe(
      "this route's own daily LLM spend cap is reached",
    );
  });
});

describe("pausedPriorities (NS-219)", () => {
  const caps = { dailyUsd: 10, monthlyUsd: 100 };

  it("lists nothing below every priority's share", () => {
    expect(pausedPriorities({ todayUsd: 7.99, monthUsd: 79.99 }, caps)).toEqual([]);
  });

  it("pauses low at 80 %, normal at 100 % and fresh at 125 % of the daily cap", () => {
    expect([
      pausedPriorities({ todayUsd: 8, monthUsd: 0 }, caps),
      pausedPriorities({ todayUsd: 10, monthUsd: 0 }, caps),
      pausedPriorities({ todayUsd: 12.5, monthUsd: 0 }, caps),
    ]).toEqual([
      [{ priority: "low", cap: "daily" }],
      [
        { priority: "low", cap: "daily" },
        { priority: "normal", cap: "daily" },
      ],
      [
        { priority: "low", cap: "daily" },
        { priority: "normal", cap: "daily" },
        { priority: "fresh", cap: "daily" },
      ],
    ]);
  });

  it("names the monthly cap when only it holds, and nothing without caps", () => {
    expect([
      pausedPriorities({ todayUsd: 1, monthUsd: 80 }, caps),
      pausedPriorities({ todayUsd: 999, monthUsd: 9999 }, { dailyUsd: null, monthlyUsd: null }),
    ]).toEqual([[{ priority: "low", cap: "monthly" }], []]);
  });
});
