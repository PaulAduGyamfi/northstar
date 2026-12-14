import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bundledLogo, companyLogoHref } from "./company-logo";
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

  it("renders exact local company logos before hydration and avoids fuzzy matches", () => {
    expect(renderToStaticMarkup(<Monogram name="Tesla, Inc." />)).toContain(
      "/companies/tesla.com.png",
    );
    expect(bundledLogo("T-Mobile US")).toBe("/companies/t-mobile.com.png");
    expect(bundledLogo("Tesla Partners")).toBeNull();
  });

  it("builds a same-origin API logo path for real companies and skips placeholders", () => {
    expect([
      companyLogoHref("Stripe"),
      companyLogoHref("  Globex & Co  "),
      companyLogoHref("Unknown company"),
      companyLogoHref("Untitled job"),
      companyLogoHref("   "),
    ]).toEqual([
      "/api/company-logo?company=Stripe",
      "/api/company-logo?company=Globex%20%26%20Co",
      null,
      null,
      null,
    ]);
  });
});

describe("a status pill", () => {
  it("always carries its words, with its tone as data for the color", () => {
    expect(renderToStaticMarkup(<StatusPill tone="needs">Needs you</StatusPill>)).toMatch(
      /^<span class="status-pill status-label text-meta font-medium text-needs bg-needs-wash" data-tone="needs">Needs you<\/span>$/,
    );
  });

  it("pulses a queued or sending pill three times, only for people who haven't asked for less motion", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "app", "globals.css"), "utf8");
    const start = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    const motion = css.slice(start, css.indexOf("\n}\n", start));
    expect([
      /\.status-pill\[data-tone="queue"\]::before,\s*\.status-pill\[data-tone="sending"\]::before \{[^}]*animation: pulse-dot 1\.6s ease-in-out 3;/.test(
        motion,
      ),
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
    expect(html).toMatch(/Needs you <span class="[^"]*bg-needs-wash[^"]*text-needs">2<\/span>/);
  });

  it("leaves out a count it couldn't read, never showing 0", () => {
    expect(html).toMatch(/>In queue<\/button>/);
  });
});

// Tailwind's theme holds only the tokens (app/tailwind.css), so no utility can name a raw color.
// This keeps it so: no hex color and no arbitrary color utility (`bg-[#…]`) in any component or in
// the CSS files outside globals.css's token blocks (shell.test.tsx checks globals.css itself).
describe("colors in the obsidian pieces", () => {
  const ROOT = join(import.meta.dirname, "..");
  const filesUnder = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? filesUnder(path) : [path];
    });
  const scanned = [...filesUnder(join(ROOT, "src")), ...filesUnder(join(ROOT, "app"))].filter(
    (f) =>
      (f.endsWith(".tsx") && !f.endsWith(".test.tsx")) ||
      f.endsWith("tailwind.css") ||
      f.endsWith("workspace.css"),
  );

  it("come only from the tokens: no hex color or arbitrary color utility outside them", () => {
    const offenders = scanned
      .filter((f) => !f.endsWith(join("app", "layout.tsx")))
      .filter((f) => /#[0-9a-f]{6}([0-9a-f]{2})?\b|-\[#/i.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(ROOT.length));
    expect(offenders).toEqual([]);
  });
});
