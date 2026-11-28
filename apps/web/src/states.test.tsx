import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ErrorPage from "../app/error";
import Loading from "../app/loading";
import NotFound from "../app/not-found";
import { CANT_REACH, CantReach } from "./cant-reach";

// Loading, error and not-found states (NS-292 slice 3, UX-010/015), and one shared line for
// "can't reach Northstar".

const APP = join(import.meta.dirname, "..", "app");
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}
const TSX = filesUnder(APP).filter((f) => f.endsWith(".tsx"));

describe("the app's states", () => {
  it("shows the nav and a calm line while a page loads", () => {
    const html = renderToStaticMarkup(<Loading />);
    expect(html).toContain('<nav class="pill-nav"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Getting your page ready");
  });

  it("says a missing page doesn't exist and links back to Today", () => {
    const html = renderToStaticMarkup(<NotFound />);
    expect(html).toContain("<h1>Page not found</h1>");
    expect(html).toContain('href="/"');
  });

  it("offers to try again on an error and never shows the error's own text", () => {
    const secret = new Error("token=abc123 at /home/paul/private");
    const html = renderToStaticMarkup(<ErrorPage error={secret} retry={() => {}} />);
    expect(html).toContain("Try again");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("abc123");
    expect(html).not.toContain("/home/paul");
  });

  it("says the same thing on every page when Northstar can't be reached, with no commands", () => {
    expect(renderToStaticMarkup(<CantReach />)).toContain(CANT_REACH.replaceAll("'", "&#x27;"));
    expect(CANT_REACH).not.toMatch(/pnpm|API|--/);
    const own = TSX.filter((f) =>
      /isn't answering|API unreachable|@northstar\/api start/.test(readFileSync(f, "utf8")),
    );
    expect(own).toEqual([]);
  });

  it("uses the shared line on every page that handles an unreachable Northstar", () => {
    const pages = TSX.filter((f) => f.endsWith("page.tsx"));
    const own = pages.filter((f) => {
      const text = readFileSync(f, "utf8");
      return /"unreachable"/.test(text) && !text.includes("src/cant-reach");
    });
    expect(own).toEqual([]);
  });

  it("retries the page on Try again, re-fetching it, never just redrawing the failure", () => {
    let retried = 0;
    const page = ErrorPage({ error: new Error("x"), retry: () => retried++ });
    // The button is the page's one onClick: find it in the element tree and press it.
    const find = (node: unknown): (() => void) | null => {
      if (node === null || typeof node !== "object") return null;
      const props = (node as { props?: Record<string, unknown> }).props ?? {};
      if (typeof props.onClick === "function") return props.onClick as () => void;
      const kids = props.children;
      for (const kid of Array.isArray(kids) ? kids : [kids]) {
        const hit = find(kid);
        if (hit) return hit;
      }
      return null;
    };
    find(page)?.();
    expect(retried).toBe(1);
  });

  it("has a loading, error and not-found file at the app root", () => {
    for (const name of ["loading.tsx", "error.tsx", "not-found.tsx"]) {
      expect(TSX).toContain(join(APP, name));
    }
  });
});
