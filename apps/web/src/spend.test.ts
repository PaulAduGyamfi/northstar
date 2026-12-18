import { describe, expect, it } from "vitest";
import { applicationCost, spendView } from "./spend";

// Model spend on Health (NS-219): the words for usage and for each paused priority.

const body = {
  todayUsd: 4.2,
  monthUsd: 31.5,
  dailyCapUsd: 5,
  monthlyCapUsd: 100,
  paused: [] as { priority: "low" | "normal" | "fresh"; cap: "daily" | "monthly" }[],
  routes: [] as {
    route: string;
    todayCalls: number;
    todayUsd: number;
    monthCalls: number;
    monthUsd: number;
    dailyCapUsd: number | null;
    paused: boolean;
  }[],
};

const row = (route: string, over: Partial<(typeof body.routes)[number]> = {}) => ({
  route,
  todayCalls: 1,
  todayUsd: 0.5,
  monthCalls: 12,
  monthUsd: 3,
  dailyCapUsd: null,
  paused: false,
  ...over,
});

describe("spendView", () => {
  it("shows today's and this month's spend against each cap, and nothing paused", () => {
    expect(spendView(body)).toEqual({
      usage: [
        "Today: $4.20 of your $5.00 daily limit",
        "This month: $31.50 of your $100.00 monthly limit",
      ],
      paused: [],
      routes: [],
      summary: "Nothing is paused.",
    });
  });

  it("says what each kind of help cost today and this month, with its own limit (NS-362)", () => {
    expect(
      spendView({
        ...body,
        routes: [
          row("mail-classify", { dailyCapUsd: 2 }),
          row("brand-new-route", { todayCalls: 0, todayUsd: 0 }),
        ],
      }).routes,
    ).toEqual([
      "Sorting your email: $0.50 today in 1 use, $3.00 this month in 12 uses. Its own daily limit is $2.00.",
      "Other AI help: $0.00 today in 0 uses, $3.00 this month in 12 uses.",
    ]);
  });

  it("keeps the totals but never says nothing is paused when the routes can't be read (NS-362)", () => {
    const view = spendView({ ...body, routes: null });
    expect([view.routes, view.summary, view.usage.length]).toEqual([
      null,
      "Nothing is paused by your total limits. Limits for each kind of help can't be checked now.",
      2,
    ]);
  });

  it("names a kind of help its own daily limit paused, and says when it resumes (NS-362)", () => {
    const view = spendView({
      ...body,
      routes: [row("answer-draft", { todayUsd: 1, dailyCapUsd: 1, paused: true })],
    });
    expect([view.paused, view.summary]).toEqual([
      [
        "Drafting answers to application questions is paused: it reached its own daily limit. It starts again when the daily limit resets, or sooner if you raise it.",
      ],
      "Some AI help is paused because it reached your spending limit.",
    ]);
  });

  it("says when there is no cap", () => {
    expect(spendView({ ...body, dailyCapUsd: null, monthlyCapUsd: null }).usage).toEqual([
      "Today: $4.20 (no daily limit)",
      "This month: $31.50 (no monthly limit)",
    ]);
  });

  it("names each paused kind of work, the cap and share that holds it, and when it resumes", () => {
    expect(
      spendView({
        ...body,
        paused: [
          { priority: "low", cap: "daily" },
          { priority: "normal", cap: "daily" },
          { priority: "fresh", cap: "monthly" },
        ],
      }),
    ).toEqual({
      usage: [
        "Today: $4.20 of your $5.00 daily limit",
        "This month: $31.50 of your $100.00 monthly limit",
      ],
      paused: [
        "Sorting job mail is paused: today's spend reached 80% of the daily limit. It starts again when the daily limit resets, or sooner if you raise it.",
        "Drafting and other AI help is paused: today's spend reached the daily limit. It starts again when the daily limit resets, or sooner if you raise it.",
        "Reading new jobs, matching them and finding sign-in codes is paused: this month's spend reached 125% of the monthly limit. It starts again when the monthly limit resets, or sooner if you raise it.",
      ],
      routes: [],
      summary: "Some AI help is paused because it reached your spending limit.",
    });
  });

  it("says the monthly limit when it would still hold after the daily one resets", () => {
    const both = { ...body, todayUsd: 8, dailyCapUsd: 10, monthUsd: 85, monthlyCapUsd: 100 };
    expect(spendView({ ...both, paused: [{ priority: "low", cap: "daily" }] }).paused).toEqual([
      "Sorting job mail is paused: today's spend reached 80% of the daily limit. It starts again when the monthly limit resets, or sooner if you raise it.",
    ]);
  });
});

describe("applicationCost", () => {
  const month = {
    ...body,
    monthUsd: 1,
    monthSubmissions: 20,
    routes: [
      row("answer-draft", { monthUsd: 0.7 }),
      row("job-embed", { monthUsd: 0.1 }),
      row("story-draft", { monthUsd: 0.2 }),
    ],
  };
  it("shows the complete cost, ongoing model cost, sample and goal", () => {
    const view = applicationCost(month);
    expect(view.summary).toContain("$0.050");
    expect(view.summary).toContain("within");
    expect(view.detail).toContain("20 applications");
    expect(view.detail).toContain("36 AI calls");
    expect(view.detail).toContain("$0.035");
    expect(view.detail).toContain("$0.10");
    expect(view.detail).toContain("$0.20");
    const higher = { ...month, monthUsd: 1.01, routes: [row("answer-draft", { monthUsd: 1.01 })] };
    expect(applicationCost(higher).summary).toContain("above");
  });
  it("labels a cost that rounds back down to the goal", () => {
    const near = { ...month, monthUsd: 1.001, routes: [row("answer-draft", { monthUsd: 1.001 })] };
    expect(applicationCost(near).summary).toContain("Just over $0.050");
  });
  it("distinguishes zero, too few and incomplete data from a real estimate", () => {
    expect(applicationCost({ ...month, monthSubmissions: 0 }).summary).toContain("No submissions");
    expect(applicationCost({ ...month, monthSubmissions: 19 }).summary).toContain("Too few");
    for (const variant of [{ routes: null }, { monthSubmissions: null }, { monthUsd: 2 }]) {
      expect(applicationCost({ ...month, ...variant }).summary).toContain("unavailable");
    }
  });
});
