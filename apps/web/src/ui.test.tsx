import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Segmented } from "./segmented";
import { ListRow, Monogram, monogramLetter, PillLink, StatusPill } from "./ui";

// The obsidian pieces (NS-366, issue 746). Synthetic names only.

describe("a company's monogram", () => {
  it("takes the first letter of the name, in capitals", () => {
    expect(monogramLetter("  globex example")).toBe("G");
  });

  it("skips leading marks to the first letter or digit", () => {
    expect(monogramLetter("(37signals Example)")).toBe("3");
  });

  it("shows a dot, never a made-up letter, for a name with no letter", () => {
    expect(monogramLetter("  -- ")).toBe("·");
  });

  it("is hidden from screen readers, since the name is written beside it", () => {
    expect(renderToStaticMarkup(<Monogram name="Acme Example" />)).toMatch(
      /^<span class="monogram [^"]*" aria-hidden="true">A<\/span>$/,
    );
  });
});

describe("a status pill", () => {
  it("always carries its words, with its tone as data for the color", () => {
    expect(renderToStaticMarkup(<StatusPill tone="needs">Needs you</StatusPill>)).toMatch(
      /^<span class="status-pill status-label text-meta font-medium text-needs bg-needs-wash" data-tone="needs">Needs you<\/span>$/,
    );
  });

  it("pulses only a queued pill, and only for people who haven't asked for less motion", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "app", "globals.css"), "utf8");
    const start = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    const motion = css.slice(start, css.indexOf("\n}\n", start));
    expect([
      motion.includes('.status-pill[data-tone="queue"]::before {\n    animation: pulse-dot'),
      css.replace(motion, "").includes("pulse-dot 1.6s"),
    ]).toEqual([true, false]);
  });
});

describe("a list row", () => {
  it("puts the title over the subtitle, with the trailing part on the right", () => {
    const html = renderToStaticMarkup(
      <ListRow title="Backend Engineer" subtitle="Globex, Remote" trailing="2 hours ago" />,
    );
    expect(html.indexOf("Backend Engineer") < html.indexOf("Globex, Remote")).toBe(true);
    expect(html).toContain('text-meta text-muted">2 hours ago</div>');
  });

  it("leaves out an empty subtitle rather than drawing a blank line", () => {
    expect(renderToStaticMarkup(<ListRow title="Backend Engineer" />)).not.toContain(
      "text-sub text-muted",
    );
  });
});

describe("a pill link", () => {
  it("is a full-width link a whole tap tall", () => {
    expect(renderToStaticMarkup(<PillLink href="/jobs">See all your jobs</PillLink>)).toMatch(
      /^<a class="pill-link flex min-h-\(--tap\) w-full [^"]*" href="\/jobs">See all your jobs<\/a>$/,
    );
  });
});

describe("the segmented control", () => {
  const segments = [
    { key: "sent", label: "Sent", count: 4 },
    { key: "queue", label: "In queue", count: null },
    { key: "needs", label: "Needs you", count: 2, tone: "needs" as const },
  ] as const;
  const html = renderToStaticMarkup(
    <Segmented label="Show" segments={segments} value="sent" onChange={() => {}} />,
  );

  it("names the group and marks only the chosen segment as pressed", () => {
    expect([
      html.includes('<legend class="visually-hidden">Show</legend>'),
      html.match(/aria-pressed="true"/g)?.length,
      html.match(/aria-pressed="false"/g)?.length,
    ]).toEqual([true, 1, 2]);
  });

  it("colors the Needs you count amber", () => {
    expect(html).toContain('Needs you<span class="text-needs">2</span>');
  });

  it("leaves out a count it couldn't read, never showing 0", () => {
    expect(html).toMatch(/>In queue<\/button>/);
  });
});
