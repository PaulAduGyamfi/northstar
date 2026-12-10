import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountMenu, SIGN_IN_WORD } from "./account-menu";
import { DOT_WORD, MORE, PillNav, sectionOf, TABS } from "./pill-nav";

// Navigation (NS-292 slice 2, UX-013): every page can be reached from the nav, and each page
// marks the one place it lives.

const APP = join(import.meta.dirname, "..", "app");

function pagesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pagesUnder(path);
    return name === "page.tsx" ? [path] : [];
  });
}
// Each page file with its route: app/pipeline/[id]/page.tsx is /pipeline/[id].
const PAGES = pagesUnder(APP).map((file) => {
  const dir = relative(APP, join(file, "..")).split(sep).join("/");
  return { file, route: dir === "" ? "/" : `/${dir}` };
});
// Pages a signed-out visitor sees, with no nav.
const NO_NAV = ["/sign-in"];

// The `current` each AppShell on a page passes to the nav.
function currents(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/<AppShell current="([^"]+)"/g)].map(
    (m) => m[1] ?? "",
  );
}

describe("the nav", () => {
  it("links only to pages that exist", () => {
    for (const item of [...TABS, ...MORE]) {
      const dir = item.href === "/" ? APP : join(APP, ...item.href.slice(1).split("/"));
      expect(existsSync(join(dir, "page.tsx")), item.href).toBe(true);
    }
  });

  it("reaches every signed-in page through a tab or More", () => {
    for (const { route } of PAGES.filter((p) => !NO_NAV.includes(p.route))) {
      expect(sectionOf(route), route).not.toBeNull();
    }
  });

  it("marks exactly one place on every page, under the page's own section", () => {
    for (const { file, route } of PAGES.filter((p) => !NO_NAV.includes(p.route))) {
      const shells = currents(file);
      expect(shells.length, route).toBeGreaterThan(0);
      for (const current of shells) {
        // The page names its own section, never another page's.
        expect(sectionOf(current), route).toBe(sectionOf(route.replace("/[id]", "")));
        const html = renderToStaticMarkup(<PillNav current={current} health={null} />);
        expect(html.match(/aria-current="page"/g)?.length, route).toBe(1);
      }
    }
  });

  it("lights More only when the page lives inside it", () => {
    const lit = (current: string) =>
      renderToStaticMarkup(<PillNav current={current} />).includes('data-active="true"');
    expect(lit("/grow")).toBe(true);
    expect(lit("/settings/search")).toBe(false);
    expect(lit("/inbox")).toBe(true);
    expect(lit("/jobs")).toBe(true);
    expect(lit("/settings")).toBe(false);
    expect(lit("/pipeline/metrics")).toBe(false);
    expect(lit("/")).toBe(false);
  });

  it("tells a screen reader which More page it is on, since the menu starts closed", () => {
    expect(renderToStaticMarkup(<PillNav current="/interviews" />)).toContain(
      '<span class="visually-hidden">, you are on Interviews</span>',
    );
    expect(renderToStaticMarkup(<PillNav current="/pipeline" />)).not.toContain("you are on");
  });

  // NS-366 (issue 746): Paul's dock has three tabs; Jobs and every other page sit under More.
  it("puts Paul's three tabs on the dock, with every other page under More", () => {
    expect([TABS.map((t) => t.label), MORE.map((m) => m.label)]).toEqual([
      ["Activity", "Applications", "Account"],
      ["To approve", "Jobs", "Inbox", "Interviews", "Grow", "Career DNA", "Status"],
    ]);
  });

  it("files a path under its own section only, never one that merely starts the same way", () => {
    expect(sectionOf("/pipeline/metrics")?.label).toBe("Applications");
    expect(sectionOf("/settings/accounts")?.label).toBe("Account");
    expect(sectionOf("/")?.label).toBe("Activity");
    expect(sectionOf("/jobsearch")).toBeNull();
    expect(sectionOf("/sign-in")).toBeNull();
  });
});

describe("the dock's health dot and the sign-in menu (issue 574, items 17 and 18)", () => {
  it("puts the dot's state in words beside it, keeping its label for screen readers", () => {
    const html = renderToStaticMarkup(<PillNav current="/" health="degraded" />);
    expect(html).toContain('aria-label="Status: something needs a look"');
    expect(html).toContain(
      `<span class="health-name" aria-hidden="true">${DOT_WORD.degraded}</span>`,
    );
    expect(Object.values(DOT_WORD)).toEqual(["All working", "Needs a look", "Can't check"]);
  });

  it("names the sign-in menu and leaves Account to the dock", () => {
    const html = renderToStaticMarkup(<AccountMenu />);
    expect(html).toContain(`<span class="account-menu-word">${SIGN_IN_WORD}</span>`);
    expect(html).not.toContain('href="/settings"');
  });
});
