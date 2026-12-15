import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Phone width (NS-292 slice 5): nothing on a page scrolls sideways on a 390px or 320px phone.
// A browser check takes the screenshots in the PR; these tests hold the rules that make it so.

const APP = join(import.meta.dirname, "..", "app");
const CSS = readFileSync(join(APP, "globals.css"), "utf8");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}
const TSX = [...filesUnder(APP), ...filesUnder(join(APP, "..", "src"))]
  .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
  .map((f) => ({ f, text: readFileSync(f, "utf8") }));

// The body of the first `@media (<query>) { … }` block holding `needle`, matched by braces.
function mediaBlock(query: string, needle: string): string {
  let from = 0;
  for (;;) {
    const start = CSS.indexOf(`@media (${query})`, from);
    if (start < 0) return "";
    let depth = 0;
    let end = start;
    for (let i = CSS.indexOf("{", start); i < CSS.length; i++) {
      if (CSS[i] === "{") depth++;
      if (CSS[i] === "}" && --depth === 0) {
        end = i;
        break;
      }
    }
    // Unbalanced braces: fail the test rather than loop on the same block forever.
    if (end === start) return "";
    const body = CSS.slice(start, end);
    if (body.includes(needle)) return body;
    from = end;
  }
}

describe("form controls on a phone", () => {
  it("a dropdown, file picker or text field never grows wider than its column", () => {
    const start = CSS.indexOf("/* A dropdown, file picker or text field");
    const rule = CSS.slice(start, CSS.indexOf("}", start));
    expect(rule.endsWith("select,\ninput {\n  max-width: 100%;\n")).toBe(true);
  });

  it("a list row's parts may shrink to the row, so a dropdown or field inside one can too", () => {
    const start = CSS.indexOf(".mail-list > li > *,");
    const rule = CSS.slice(start, CSS.indexOf("}", start));
    expect([
      rule.includes(".switch-list li > *"),
      rule.includes("min-width: 0"),
      rule.includes("max-width: 100%"),
    ]).toEqual([true, true, true]);
  });

  it("a label in a row of controls may shrink to the row, so the dropdown inside it can too", () => {
    const start = CSS.indexOf(".feature-actions > label {");
    const rule = CSS.slice(start, CSS.indexOf("}", start));
    expect([start >= 0, rule.includes("min-width: 0"), rule.includes("max-width: 100%")]).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe("the Queue's keys on a phone", () => {
  it("hides the key hint on a small screen that can't hover, but not on a zoomed-in computer", () => {
    expect([
      mediaBlock("max-width: 640px) and (hover: none", ".queue-keys").includes("display: none"),
      // No width-only block names it: its rules would end before the next block starts.
      /@media \(max-width: 640px\) \{[^@]*\.queue-keys/.test(CSS),
    ]).toEqual([true, false]);
  });
});

describe("the Queue's rows on a phone", () => {
  it("wraps job titles and companies even when they have no spaces", () => {
    expect(CSS.match(/\.queue-rest-text \{([^}]+)\}/)?.[1]).toContain("overflow-wrap: anywhere");
  });
});

describe("tables on a phone", () => {
  it("every table under app/ is a stack-table, which turns its rows into cards", () => {
    const plain = TSX.filter(({ text }) => /<table(?![^>]*stack-table)/.test(text)).map(
      ({ f }) => f,
    );
    expect(plain).toEqual([]);
  });

  it("every cell of a stack-table names its column, so each card line has a label", () => {
    const unlabelled = TSX.filter(({ text }) => text.includes("stack-table")).flatMap(
      ({ f, text }) =>
        [...text.matchAll(/<td(?![^>]*data-label)[^>]*>/g)].map((m) => `${f}: ${m[0]}`),
    );
    expect(unlabelled).toEqual([]);
  });

  it("under 640px a stack-table hides its header row and shows each cell with its label", () => {
    const phone = mediaBlock("max-width: 640px", ".stack-table");
    expect([
      phone.includes(".stack-table thead"),
      phone.includes(".stack-table tr"),
      phone.includes("content: attr(data-label)"),
    ]).toEqual([true, true, true]);
  });

  it("a second status line stays under the status and out of the label column", () => {
    const phone = mediaBlock("max-width: 640px", ".stack-table");
    expect(phone).toMatch(/\.stack-table td > \*\s*\{[^}]*grid-column: 2;/);
    expect(phone).toMatch(/\.stack-table td::before\s*\{[^}]*grid-column: 1;/);
  });
});

describe("filters and the nav on a phone", () => {
  it("filter fields wrap, and take the full width under 640px", () => {
    const phone = mediaBlock("max-width: 640px", ".filters");
    const filters = CSS.slice(
      CSS.indexOf(".filters {"),
      CSS.indexOf("}", CSS.indexOf(".filters {")),
    );
    expect([filters.includes("flex-wrap: wrap"), phone.includes(".filters label")]).toEqual([
      true,
      true,
    ]);
  });

  it("the bottom bar's items get tighter at 360px, so all five fit a 320px phone", () => {
    expect(mediaBlock("max-width: 360px", ".pill-nav > a")).toContain("font-size: var(--text-xs)");
  });

  // NS-296: `.pill-nav span`'s padding outranked `.visually-hidden`'s, so "you are on …" took
  // 32px and ended 6px past a 390px phone's edge.
  it("the nav's padding never reaches its hidden words, which are clipped to nothing", () => {
    const rule = (selector: string) => {
      const at = CSS.indexOf(`${selector} {`);
      return at < 0 ? "" : CSS.slice(at, CSS.indexOf("}", at));
    };
    const nav = rule(".pill-nav .visually-hidden");
    expect([
      rule(".visually-hidden").includes("clip-path: inset(50%)"),
      nav.includes("padding: 0"),
      nav.includes("margin: -1px"),
    ]).toEqual([true, true, true]);
  });

  // NS-296: the setup checklist's "Turn on notifications" step links to `/settings#notifications`.
  it("Account keeps the notifications control under the id the setup step links to", () => {
    const account = TSX.find(({ f }) => f === join(APP, "settings", "page.tsx"));
    expect(account?.text).toContain('id="notifications"');
  });

  it("the pipeline's filters use the wrapping layout", () => {
    const page = TSX.find(({ f }) => f.endsWith(join("pipeline", "page.tsx")));
    expect(page?.text).toContain('className="filters"');
  });
});

describe("the segmented switches on a phone (NS-431)", () => {
  // The audit's 390px walk: Applications' Live | Queue | List ran 5px past the edge, because it
  // was kept from shrinking (shrink-0) in a title row that couldn't wrap.
  const segmented = TSX.flatMap(({ f, text }) =>
    [...text.matchAll(/className="(segmented [^"]*)"/g)].map((m) => ({ f, cls: m[1] ?? "" })),
  );

  it("finds the switches it checks", () => {
    expect(segmented.length).toBeGreaterThanOrEqual(2);
  });

  it("never keeps a segmented switch from shrinking, and never lets one grow past its row", () => {
    expect(
      segmented
        .filter(
          ({ cls }) => cls.split(" ").includes("shrink-0") || !/\b(max-w-full|min-w-0)\b/.test(cls),
        )
        .map(({ f }) => f),
    ).toEqual([]);
  });

  it("lets Applications' title row wrap, so the switch moves under the title on a narrow phone", () => {
    const view = readFileSync(join(APP, "pipeline", "applications-view.tsx"), "utf8");
    const row = view.slice(view.lastIndexOf("<div", view.indexOf("<h1")), view.indexOf("<h1"));
    expect(row.includes("flex-wrap")).toBe(true);
  });
});
