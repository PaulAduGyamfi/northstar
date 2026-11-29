import { describe, expect, it } from "vitest";
import { spendView } from "./spend";

// Model spend on Health (NS-219): the words for usage and for each paused priority.

const body = {
  todayUsd: 4.2,
  monthUsd: 31.5,
  dailyCapUsd: 5,
  monthlyCapUsd: 100,
  paused: [] as { priority: "low" | "normal" | "fresh"; cap: "daily" | "monthly" }[],
};

describe("spendView", () => {
  it("shows today's and this month's spend against each cap, and nothing paused", () => {
    expect(spendView(body)).toEqual({
      usage: [
        "Today: $4.20 of your $5.00 daily limit",
        "This month: $31.50 of your $100.00 monthly limit",
      ],
      paused: [],
      summary: "Nothing is paused.",
    });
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
        "Reading new postings, matching jobs and verification emails is paused: this month's spend reached 125% of the monthly limit. It starts again when the monthly limit resets, or sooner if you raise it.",
      ],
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
