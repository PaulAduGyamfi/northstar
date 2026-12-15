import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DnaChart } from "../app/career-dna/dna-chart";
import { topDirections } from "./career-dna";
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
