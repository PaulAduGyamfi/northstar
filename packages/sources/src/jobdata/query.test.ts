import { describe, expect, it } from "vitest";
import { EndpointNotAllowed, jobDataUrl } from "./endpoints.js";
import { MAX_PHRASES, phrase, providerQuery } from "./query.js";

// The provider's request from Paul's preferences (NS-527). Invented titles and places.

const prefs = (
  over: Partial<{ titles: string[]; locations: string[]; remote: string[] }> = {},
) => ({
  titles: over.titles ?? ["Backend Engineer"],
  locations: over.locations ?? ["Austin, Texas, United States"],
  remote: (over.remote ?? []) as ("onsite" | "hybrid" | "remote")[],
});

describe("providerQuery", () => {
  it("asks for the last day's postings by title and place as quoted OR phrases, in plain text", () => {
    expect(
      providerQuery(
        prefs({ titles: ["Backend Engineer", "Platform Engineer"], remote: ["onsite"] }),
      ),
    ).toEqual({
      time_frame: "24h",
      limit: "100",
      description_format: "text",
      title: '"Backend Engineer" OR "Platform Engineer"',
      location: '"Austin, Texas, United States"',
    });
  });

  it("asks for no place when Paul wants remote work, leaving place to scoring", () => {
    expect(providerQuery(prefs({ remote: ["remote", "onsite"] }))?.location).toBeUndefined();
  });

  it("never sends Remote or Anywhere as a place", () => {
    expect(
      providerQuery(prefs({ locations: ["Remote", "anywhere", "Denver, Colorado, United States"] }))
        ?.location,
    ).toBe('"Denver, Colorado, United States"');
  });

  it("asks nothing without a usable title, so the whole feed is never read", () => {
    expect([
      providerQuery(null),
      providerQuery(prefs({ titles: [] })),
      providerQuery(prefs({ titles: ['""', "***"] })),
    ]).toEqual([null, null, null]);
  });

  it("drops search syntax from Paul's words: quotes, operators and control characters", () => {
    expect([
      phrase('Data "Engineer" | !marketing'),
      phrase("Site\u0000Reliability\nEngineer"),
      phrase("C++ / C# Developer (Senior)"),
    ]).toEqual([
      "Data Engineer marketing",
      "Site Reliability Engineer",
      "C++ / C# Developer (Senior)",
    ]);
  });

  it("keeps at most 10 different phrases of at most 80 characters, case aside", () => {
    const titles = ["Engineer", "engineer", ...Array.from({ length: 12 }, (_, i) => `Role ${i}`)];
    const title = providerQuery(prefs({ titles: [...titles, "x".repeat(200)] }))?.title ?? "";
    expect([
      title.split(" OR ").length,
      title.includes('"engineer"'),
      phrase("y".repeat(200)).length,
    ]).toEqual([MAX_PHRASES, false, 80]);
  });

  it("builds only queries the client's allowlist takes", () => {
    const query = providerQuery(
      prefs({
        titles: ['Weird "title" & <script>', "Ünïcödé Ingenieur", "x".repeat(300)],
        locations: ["São Paulo, São Paulo, Brazil", "Zürich; DROP TABLE"],
        remote: ["hybrid"],
      }),
    );
    expect(query === null ? null : jobDataUrl("active-ats", query).pathname).toBe("/v1/active-ats");
  });

  it("refuses a title value with a stray quote or operator at the allowlist", () => {
    const bad = ['"a" OR b', '"a"|"b"', '"a" AND "b"', `"${"a".repeat(81)}"`, '""'];
    expect(
      bad.map((title) => {
        try {
          jobDataUrl("active-ats", { title });
          return "sent";
        } catch (error) {
          return error instanceof EndpointNotAllowed ? error.code : "other";
        }
      }),
    ).toEqual(bad.map(() => "query_value"));
  });

  it("cuts a long phrase by whole letters, so one outside the basic plane is never split", () => {
    const cut = phrase(`${"a".repeat(79)}\u{20000}b`);
    expect([
      Array.from(cut).length,
      jobDataUrl("active-ats", { title: `"${cut}"` }).pathname,
    ]).toEqual([80, "/v1/active-ats"]);
  });
});
