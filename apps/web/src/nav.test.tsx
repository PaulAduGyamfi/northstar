import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PillNav, ReviewCount, sectionOf, TABS, TOOLS } from "./pill-nav";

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
// Pages a signed-out visitor sees, with no nav: sign-in, and (NS-540, ADR-0086 item 8) the public
// Career DNA preview.
const NO_NAV = ["/sign-in", "/try/career-dna"];

// The `current` each AppShell on a page passes to the nav.
function currents(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/<AppShell current="([^"]+)"/g)].map(
    (m) => m[1] ?? "",
  );
}

describe("the nav", () => {
  it("links only to pages that exist", () => {
    for (const item of [...TABS, ...TOOLS]) {
      const dir = item.href === "/" ? APP : join(APP, ...item.href.slice(1).split("/"));
      expect(existsSync(join(dir, "page.tsx")), item.href).toBe(true);
    }
  });

  it("reaches every signed-in page through a tab or header link", () => {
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

  it("keeps daily destinations in one order and groups related sections", () => {
    expect(TABS.map((t) => t.label)).toEqual([
      "Activity",
      "Jobs",
      "Applications",
      "Review",
      "Inbox",
    ]);
    expect(sectionOf("/interviews")?.label).toBe("Inbox");
    expect(sectionOf("/grow/tracks")?.label).toBe("Activity");
    expect(sectionOf("/career-dna")?.label).toBe("Activity");
    expect(sectionOf("/approvals/approve")?.label).toBe("Review");
  });

  it("files a path under its own section only, never one that merely starts the same way", () => {
    expect(sectionOf("/pipeline/metrics")?.label).toBe("Applications");
    expect(sectionOf("/settings/accounts")?.label).toBe("Account");
    expect(sectionOf("/")?.label).toBe("Activity");
    expect(sectionOf("/jobsearch")).toBeNull();
    expect(sectionOf("/sign-in")).toBeNull();
  });
});

it("puts named Status and Account links outside the dock, even if status is unavailable", () => {
  const html = renderToStaticMarkup(<PillNav current="/" />);
  expect(html.split("</nav>")[1]).toContain('href="/settings"');
  expect(html.split("</nav>")[1]).toContain('href="/health"');
  expect(html).not.toContain("<details");
});

it("hides zero, distinguishes an unavailable total and reads the full count to screen readers", () => {
  const render = (count: number | null) => renderToStaticMarkup(<ReviewCount count={count} />);
  expect(render(0)).toBe("");
  expect(render(null)).toContain("count unavailable");
  expect(render(123)).toContain("99+");
  expect(render(123)).toContain("123 open tasks");
});
