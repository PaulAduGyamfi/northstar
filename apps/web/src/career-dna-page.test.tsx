import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DnaChart } from "../app/career-dna/dna-chart";
import { GitHubProjects } from "../app/career-dna/github-projects";
import { Requirements } from "../app/career-dna/requirements";
import { evidenceGuide, topDirections } from "./career-dna";
import { rowId } from "./career-dna-chart";

// The Career DNA page's chart and cards (NS-130 slice 13). Invented dimensions only.

const DIMS = ["engineering", "architecture", "infrastructure", "leadership", "communication"].map(
  (key, i) => ({
    key,
    label: key[0]?.toUpperCase() + key.slice(1),
    band: (["high", "medium", "low", "not_enough", "medium"] as const)[i] ?? "low",
    points: null,
    evidenceCount: i + 1,
  }),
);
const PAGE = readFileSync(join(__dirname, "..", "app", "career-dna", "page.tsx"), "utf8");

describe("the Career DNA chart", () => {
  it("links each point to its row in the strengths table", () => {
    const html = renderToStaticMarkup(<DnaChart dimensions={DIMS} previous={null} />);
    const hrefs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(DIMS.map((d) => rowId(d.key)));
    // The table gives every row that id.
    expect(PAGE.includes("id={rowId(d.key)}")).toBe(true);
  });

  // An image role would hide its links from screen readers (review, slice 13).
  it("is not an image, so its links stay reachable, and names each point's link with its level", () => {
    const html = renderToStaticMarkup(<DnaChart dimensions={DIMS} previous={null} />);
    expect([
      html.includes("role="),
      html.includes('aria-describedby="dna-chart-desc"'),
      html.includes('aria-label="Engineering, High"'),
      html.includes('aria-label="Leadership, Not enough evidence yet"'),
    ]).toEqual([false, true, true, true]);
  });

  it("names the chart for a screen reader and shows the outline's key only with a last report", () => {
    const without = renderToStaticMarkup(<DnaChart dimensions={DIMS} previous={null} />);
    const withLast = renderToStaticMarkup(
      <DnaChart dimensions={DIMS} previous={[{ key: "engineering", band: "medium" }]} />,
    );
    expect([
      without.includes('aria-labelledby="dna-chart-title"'),
      without.includes("<title"),
      without.includes("Your last report"),
      withLast.includes("Your last report"),
      withLast.includes('class="dna-before"'),
    ]).toEqual([true, true, false, true, true]);
  });

  it("draws nothing for fewer than three dimensions, leaving the table", () => {
    expect(renderToStaticMarkup(<DnaChart dimensions={DIMS.slice(0, 2)} previous={null} />)).toBe(
      "",
    );
  });
});

describe("the Career DNA page", () => {
  it("labels each posting by employer and role, including repeated or unknown employers", () => {
    const html = renderToStaticMarkup(
      <Requirements
        bars={["Intake lead", "Team lead", "Coordinator"].map((title, i) => ({
          rank: i + 1,
          title,
          company: i === 2 ? null : "Example Clinic",
          id: undefined,
          matched: 3,
          missing: 1,
        }))}
      />,
    );
    expect(html).toContain('aria-label="Example Clinic, Intake lead" aria-pressed="true"');
    expect(html).toContain('aria-label="Example Clinic, Team lead" aria-pressed="false"');
    expect(html).toContain('aria-label="Unknown company, Coordinator"');
    expect(html).toContain('aria-valuetext="Example Clinic, Intake lead, 3 matched · 1 missing"');
  });
  it("keeps all job positions reachable in dense charts without loading every mark", () => {
    const bars = Array.from({ length: 40 }, (_, i) => ({
      rank: i + 1,
      title: "Coordinator",
      company: "Example Clinic",
      id: undefined,
      matched: 1,
      missing: 0,
    }));
    const html = renderToStaticMarkup(<Requirements bars={bars} />);
    expect(html).toContain('max="39"');
    expect(html.match(/aria-pressed=/g)).toHaveLength(6);
    expect(html).toContain("1–6 of 40");
    expect(html).toContain('aria-label="Next job"');
  });
  it("explains the count thresholds only when they agree with the saved report", () => {
    const ranges = evidenceGuide([
      { band: "not_enough", evidenceCount: 2 },
      { band: "low", evidenceCount: 3 },
      { band: "medium", evidenceCount: 9 },
      { band: "high", evidenceCount: 10 },
    ]);
    expect(ranges).toContain("6–9");
    expect(ranges).toContain("10");
    expect(
      evidenceGuide([
        { band: "high", evidenceCount: 9 },
        { band: "medium", evidenceCount: 13 },
      ]),
    ).toContain("saved levels");
  });
  it("keeps GitHub sync instructions behind an optional disclosure", () => {
    const html = renderToStaticMarkup(<GitHubProjects projects={[]} />);
    expect(html).toMatch(/No GitHub projects synced.*<details[^>]*><summary/);
    expect(html).not.toContain("<details open");
    expect(html).toContain("Sync GitHub project");
  });
  // Paul, 2026-12-02: no share icon at all, no "Coming soon", no download.
  it("has no share, download or coming-soon control", () => {
    expect(/share|download|coming soon/i.test(PAGE)).toBe(false);
  });
  it("lists only the top 4 directions, best first as the API sends them", () => {
    expect([
      topDirections([1, 2, 3, 4, 5, 6]),
      topDirections([1]),
      PAGE.includes("topDirections("),
    ]).toEqual([[1, 2, 3, 4], [1], true]);
  });
  // Slice 15: its own read, so a failure there shows Try again and never hides the report.
  it("reads the overlooked strengths apart and shows Unreadable when that read fails", () => {
    expect([
      PAGE.includes('readApi(deps, "/career-dna/overlooked", OverlookedBody)'),
      PAGE.includes('<Unreadable what="This list"'),
    ]).toEqual([true, true]);
  });
  it("reads growth progress apart and shows Unreadable when that read fails", () => {
    expect([
      PAGE.includes('readApi(deps, "/career-dna/growth", CareerDnaGrowthBody)'),
      PAGE.includes('<Unreadable what="Your growth progress"'),
    ]).toEqual([true, true]);
  });
});

it("centres equal-width job markers without stretching their corners or changing the count scale", () => {
  const html = renderToStaticMarkup(
    <Requirements
      bars={[
        { id: "one", rank: 1, title: "Engineer", company: "One", matched: 20, missing: 1 },
        { id: "two", rank: 2, title: "Engineer", company: "Two", matched: 0, missing: 1 },
      ]}
    />,
  );
  expect(html).not.toContain('preserveAspectRatio="none"');
  expect(html).toContain('x="25%" y="4" width="20" height="62" rx="4"');
  expect(html).toContain('x="75%" y="70" width="20" height="3.1" rx="1.55"');
  expect(html.match(/translate\(-10 0\)/g)).toHaveLength(2);
});
