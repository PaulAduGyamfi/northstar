import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppShell } from "./app-shell";

// The UI foundation (NS-292 slice 1, UX-019, UX-040): one shell, the shared Daylight palette, a focus ring, AA text colors and no inline styles.

const APP = join(import.meta.dirname, "..", "app");
const CSS = readFileSync(join(APP, "globals.css"), "utf8");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}
const TSX = filesUnder(APP).filter((f) => f.endsWith(".tsx"));

// The custom properties set in a CSS block, by name.
function tokens(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g))
    out.set(m[1] ?? "", (m[2] ?? "").trim());
  return out;
}
const lightEnd = CSS.indexOf("}", CSS.indexOf(":root {"));
const darkStart = CSS.indexOf(':root[data-theme="dark"]');
const darkEnd = CSS.indexOf("}", darkStart);
const DARK = tokens(CSS.slice(darkStart, darkEnd));
const LIGHT = tokens(CSS.slice(CSS.indexOf(":root {"), lightEnd));
// WCAG 2.x relative luminance and contrast ratio for #rrggbb colors.
function channel(hex: string, i: number): number {
  const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// A token's value, failing the test when it is missing.
function token(theme: Map<string, string>, name: string): string {
  const value = theme.get(name);
  if (value === undefined) throw new Error(`${name} is not defined`);
  return value;
}

describe("the page shell", () => {
  it("renders the top bar with the brand, the nav and the account menu before one main element holding the page", () => {
    const html = renderToStaticMarkup(
      <AppShell current="/grow" health="healthy">
        Body
      </AppShell>,
    );
    expect(html).toMatch(
      /^<header class="top-bar"><a class="brand" href="\/">[\s\S]*<span>Northstar<\/span><\/a><nav class="pill-nav"[\s\S]*<\/nav><div class="user-tools">[\s\S]*<details class="account-menu">[\s\S]*<\/details><\/div><\/header><main class="page">Body<\/main>$/,
    );
  });

  it("gives a dashboard page the wider content area", () => {
    const html = renderToStaticMarkup(
      <AppShell current="/" wide>
        Body
      </AppShell>,
    );
    expect(html).toMatch(/<main class="page page-wide">Body<\/main>$/);
  });

  it("is the only way a page under app/ renders the nav", () => {
    const direct = TSX.filter((f) =>
      /<PillNav\b|from "[./]*src\/pill-nav"/.test(readFileSync(f, "utf8")),
    );
    expect(direct).toEqual([]);
  });
});

describe("the design tokens", () => {
  const COLORS = ["bg", "surface", "surface-2", "line", "ink", "muted", "coral", "coral-text"]
    .concat(["lime", "iris", "sky", "success", "success-text", "closed", "handoff"])
    .map((n) => `--${n}`);

  it("define every tokens.md color in the shared palette", () => {
    for (const name of COLORS) {
      expect(DARK.get(name), name).toMatch(/^#[0-9a-f]{6}$/);
      expect(LIGHT.get(name), `${name} light`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("define the hero radius and shadow and the spacing, type and motion scales", () => {
    const scales = ["--radius-hero", "--shadow-hero", "--space-1", "--space-8", "--text-xs"].concat(
      ["--text-display", "--ease-spring", "--duration-spring", "--duration-exit"],
    );
    for (const name of scales) expect(LIGHT.has(name), name).toBe(true);
  });

  // NS-328 slice 3 (issue 574) set a large-type floor; NS-366 moves it to Paul's own sizes. His
  // words, 2026-12-09: "Things are too jumbo, I think it because of that 80 year old comment let's
  // not have stuff look jumbo". The test still holds a floor, roomy lines, bigger headings and a
  // tap size; only the numbers changed.
  const RULES = CSS.slice(darkEnd + 1).replace(/\/\*[\s\S]*?\*\//g, "");
  // Every rule as its selectors and its declarations, in file order.
  const blocks = [...RULES.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: (m[1] ?? "").split(",").map((x) => x.trim()),
    body: m[2] ?? "",
  }));

  it("set body text at 15px with roomy lines, nothing under 12px, headings bigger, and a 44px tap size", () => {
    const sizes = [...LIGHT]
      .filter(([k]) => k.startsWith("--text-"))
      .map(([, v]) => Number.parseFloat(v));
    // All of a selector's declarations, from every rule that names it.
    const ruleFor = (sel: string) =>
      blocks
        .filter((b) => b.selectors.includes(sel))
        .map((b) => b.body)
        .join(";");
    expect({
      body: Number.parseFloat(LIGHT.get("--text-md") ?? "0"),
      smallest: Math.min(...sizes),
      tap: Number.parseFloat(LIGHT.get("--tap") ?? "0"),
      bodyRule: /font-size:\s*var\(--text-md\)/.test(ruleFor("body")),
      lineHeight:
        Number.parseFloat(ruleFor("body").match(/line-height:\s*([\d.]+)/)?.[1] ?? "0") >= 1.5,
      h1: /font-size:\s*var\(--text-display\)/.test(ruleFor("h1")),
      h2: /font-size:\s*var\(--text-lg\)/.test(ruleFor("h2")),
      headingsAboveBody:
        Number.parseFloat(LIGHT.get("--text-lg") ?? "0") >
        Number.parseFloat(LIGHT.get("--text-md") ?? "0"),
      // Sizes come only from the tokens: no px or em font size, shorthand included.
      fixedFontSizes: /font(-size)?:\s*[\d.]+(px|em|rem)/.test(RULES),
    }).toEqual({
      body: 15,
      smallest: 12,
      tap: 44,
      bodyRule: true,
      lineHeight: true,
      h1: true,
      h2: true,
      headingsAboveBody: true,
      fixedFontSizes: false,
    });
  });

  const TAPPED = [
    "button",
    "a.primary",
    'input:not([type="checkbox"]):not([type="radio"])',
    "select",
    ".field",
    ".fold > summary",
    ".pill-nav a",
    ".pill-nav summary",
    ".pill-nav .more-menu ul a",
  ];

  it("make every button, field, menu item and folded section at least the tap size", () => {
    // Every selector some rule gives the tap height.
    const tapped = blocks
      .filter((b) => /min-height:\s*var\(--tap\)/.test(b.body))
      .flatMap((b) => b.selectors);
    expect(tapped).toEqual(expect.arrayContaining(TAPPED));
  });

  it("let no later rule shrink a tapped control or turn its words back to the top", () => {
    // Controls whose words are centered by inline-flex; a field is a full-width block on purpose.
    const centered = TAPPED.filter((sel) => !/input|select|\.field/.test(sel));
    const undoes = blocks.filter(
      (b) =>
        (b.selectors.some((sel) => TAPPED.includes(sel)) &&
          [...b.body.matchAll(/min-height:\s*([^;]+);/g)].some(
            (m) => m[1]?.trim() !== "var(--tap)",
          )) ||
        (b.selectors.some((sel) => centered.includes(sel)) &&
          /display:\s*(block|inline-block|inline)\s*;/.test(b.body)),
    );
    expect(undoes.map((b) => b.selectors.join(", "))).toEqual([]);
  });

  it("draw checkboxes and radios at 24px with their whole label as the tap target", () => {
    const box = blocks.find((b) => b.selectors.includes('input[type="checkbox"]'))?.body ?? "";
    const label =
      blocks.find((b) => b.selectors.includes('label:has(> input[type="checkbox"])'))?.body ?? "";
    expect([
      /width:\s*24px/.test(box),
      /height:\s*24px/.test(box),
      /min-height:\s*var\(--tap\)/.test(label),
    ]).toEqual([true, true, true]);
  });

  it("make every other show-more summary a full tap tall", () => {
    const rule =
      blocks.find((b) => b.selectors.includes("details:not(.fold):not(.more-menu) > summary"))
        ?.body ?? "";
    expect(/min-height:\s*var\(--tap\)/.test(rule)).toBe(true);
  });

  // ADR-0038 (NS-328): the main button is calm blue, not the warning coral, at AAA contrast.
  it("give the main button a calm color with at least 7:1 text in light and dark modes, never coral", () => {
    const ratios = [LIGHT, DARK].map(
      (t) => Math.round(contrast(token(t, "--on-action"), token(t, "--action")) * 10) / 10,
    );
    const primary = CSS.match(/\.primary\s*\{([^}]*)\}/)?.[1] ?? "";
    expect({
      enough: ratios.every((r) => r >= 7),
      usesAction: /background:\s*var\(--action\)/.test(primary),
      usesCoral: /coral/.test(primary),
    }).toEqual({ enough: true, usesAction: true, usesCoral: false });
  });

  it("keep hard-coded colors inside the token blocks", () => {
    const rules = CSS.slice(darkEnd + 1);
    expect(rules.match(/#[0-9a-f]{3,8}\b/gi)).toBeNull();
    const inTsx = TSX.filter((f) => /#[0-9a-f]{6}\b/i.test(readFileSync(f, "utf8")));
    // The root layout's theme-color meta repeats --bg for the browser chrome.
    expect(inTsx.map((f) => f.slice(APP.length))).toEqual(["/layout.tsx"]);
  });

  it("give status and chip text at least 4.5:1 on the inset surface in light and dark modes", () => {
    for (const theme of [LIGHT, DARK]) {
      for (const text of ["--ink", "--muted", "--coral-text", "--success-text", "--iris"]) {
        const ratio = contrast(token(theme, text), token(theme, "--surface-2"));
        expect(ratio, text).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps status words readable on their actual fills", () => {
    for (const [ink, fill] of [
      ["sky", "sky-wash"],
      ["success-text", "success-wash"],
      ["coral-text", "coral-wash"],
      ["closed", "closed-wash"],
      ["on-accent", "nav-active"],
      ["on-action", "action-hover"],
    ] as const) {
      expect(
        Math.min(
          ...[LIGHT, DARK].map((theme) =>
            contrast(token(theme, "--" + ink), token(theme, "--" + fill)),
          ),
        ),
        ink,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("give the health dot at least 3:1 on its chip in light and dark modes", () => {
    for (const theme of [LIGHT, DARK]) {
      for (const dot of ["--success", "--iris", "--coral-text"]) {
        expect(contrast(token(theme, dot), token(theme, "--surface")), dot).toBeGreaterThanOrEqual(
          3,
        );
      }
    }
  });
});

describe("the nav focus ring", () => {
  it("takes the tabs' text color, at least 3:1 on the nav pill in light and dark modes", () => {
    expect(CSS).toMatch(/\.pill-nav :focus-visible\s*\{\s*outline-color: var\(--nav-ink\);/);
    for (const theme of [LIGHT, DARK]) {
      expect(
        contrast(token(theme, "--nav-ink"), token(theme, "--nav-surface")),
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the page styles", () => {
  it("show a focus ring for keyboard users", () => {
    expect(CSS).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--iris\)/);
  });

  it("have no inline style attribute anywhere under app/", () => {
    const inline = TSX.filter((f) => readFileSync(f, "utf8").includes("style={"));
    expect(inline).toEqual([]);
  });
});

// The finished look (NS-340, issue 661): motion only for people who haven't asked for less,
// dropdowns that draw their own arrow, and links that show they are links.
describe("the finished look", () => {
  // The body of the one `prefers-reduced-motion: no-preference` block.
  const start = CSS.indexOf("@media (prefers-reduced-motion: no-preference)");
  const motion = CSS.slice(start, CSS.indexOf("\n}\n", start));

  it("moves things only inside the no-preference block or to switch motion off", () => {
    const outside = CSS.replace(motion, "")
      .split("\n")
      .filter((line) => /^\s*(animation|transition)[a-z-]*:/.test(line))
      .map((line) => line.trim());
    expect(outside).toEqual(["transition-duration: 150ms;", "animation: none;"]);
  });

  it("gives every animation it names a keyframes rule", () => {
    const named = [...motion.matchAll(/animation:\s*([a-z-]+)/g)].map((m) => m[1]);
    const missing = named.filter((n) => !CSS.includes(`@keyframes ${n} {`));
    expect(missing).toEqual([]);
  });

  it("draws the dropdown's own arrow in place of the browser's", () => {
    expect(CSS).toMatch(/select\s*\{[^}]*appearance:\s*none;/);
  });

  it("never wipes a dropdown's drawn arrow with a class's background shorthand", () => {
    // A rule for `.field` (on many dropdowns) may set only the background's color.
    const field = CSS.match(/\n\.field \{[^}]*\}/)?.[0] ?? "";
    expect([field.includes("background-color:"), /\sbackground:/.test(field)]).toEqual([
      true,
      false,
    ]);
  });

  it("underlines a link on hover and focus", () => {
    expect(CSS).toMatch(/a:hover,\s*a:focus-visible\s*\{[^}]*text-decoration-color:/);
  });

  it("defines the depth and motion tokens in the shared palette", () => {
    for (const name of [
      "--shadow-lift",
      "--shadow-press",
      "--hero-from",
      "--hero-to",
      "--shimmer",
    ]) {
      expect(LIGHT.has(name)).toBe(true);
    }
  });
});
