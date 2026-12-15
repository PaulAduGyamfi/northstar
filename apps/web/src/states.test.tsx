import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ErrorPage from "../app/error";
import { LiveFeed } from "../app/live-feed";
import Loading from "../app/loading";
import NotFound from "../app/not-found";
import { CANT_REACH, CantReach, NOTHING_LOST, Unreadable, unreadableLine } from "./cant-reach";
import { TryAgain } from "./try-again";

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

  it("keeps the illustrated labels decorative and reserves 404 for missing pages", () => {
    const missing = renderToStaticMarkup(<NotFound />);
    const failed = renderToStaticMarkup(<ErrorPage error={new Error("x")} retry={() => {}} />);
    expect(missing).toContain('aria-hidden="true">404</div>');
    expect(failed).toContain('aria-hidden="true">Oops</div>');
  });

  it("says a missing page doesn't exist and links back to Activity", () => {
    const html = renderToStaticMarkup(<NotFound />);
    expect(html).toContain("<h1>Page not found</h1>");
    expect(html).toContain('<a href="/">Go to Activity</a>');
  });

  it("names Activity, the dock's tab, as the way back from an error", () => {
    const html = renderToStaticMarkup(<ErrorPage error={new Error("x")} retry={() => {}} />);
    expect(html).toContain('<a href="/">Go to Activity</a>');
  });

  it("shows a score only for job subjects in the initial activity feed", () => {
    const line = {
      position: "2",
      occurredAt: "2026-11-01T00:00:00Z",
      actor: "system",
      type: "job.scored",
      line: "Scored a job",
      jobTitle: "Engineer",
      company: null,
    };
    const html = renderToStaticMarkup(
      <LiveFeed
        initial={[
          { ...line, fit: { score: 86, band: "queue" } },
          {
            ...line,
            position: "1",
            type: "preferences.changed",
            line: "Settings changed",
            jobTitle: null,
          },
        ]}
      />,
    );
    expect(html).toContain("Fit 86");
    expect(html).not.toContain("Not scored yet");
  });

  it("says nothing has happened yet only once the feed was read (#574's walkthrough)", () => {
    const unread = renderToStaticMarkup(<LiveFeed initial={[]} readable={false} />);
    const read = renderToStaticMarkup(<LiveFeed initial={[]} />);
    expect([unread, read]).toEqual(["", '<p class="muted">Nothing has happened yet.</p>']);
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

  it("offers Try again and says nothing is lost when part of a page can't be read", () => {
    const html = renderToStaticMarkup(<Unreadable what="Your jobs" />);
    expect(html).toContain(unreadableLine("Your jobs").replaceAll("'", "&#x27;"));
    expect(unreadableLine("Your jobs")).toContain(NOTHING_LOST);
    expect(html).toContain("Try again");
    expect(html).toContain('role="status"');
  });

  it("says the shared line, still with Try again, when Northstar didn't answer at all", () => {
    const html = renderToStaticMarkup(<Unreadable what="Your jobs" unreachable />);
    expect(html).toContain(CANT_REACH.replaceAll("'", "&#x27;"));
    expect(html).not.toContain("Your jobs");
    expect(renderToStaticMarkup(<CantReach />)).toContain("Try again");
  });

  it("keeps a note that says what didn't happen in place of the default", () => {
    expect(unreadableLine("This list", "Nothing has been decided.")).toBe(
      "This list can't be read right now. Nothing has been decided.",
    );
  });

  it("loads the page again on Try again", () => {
    let reloaded = 0;
    const button = TryAgain({ reload: () => reloaded++ }) as { props: { onClick: () => void } };
    button.props.onClick();
    expect(reloaded).toBe(1);
  });

  it("leaves no page with a dead-end can't-be-read line of its own", () => {
    // Every can't-be-read line under app/ goes on to say nothing is lost (Unreadable, or a
    // button's own words); any quote style or ending counts.
    const own = TSX.filter((f) =>
      /can't be read right now\.(?! Nothing is lost)/.test(readFileSync(f, "utf8")),
    );
    expect(own).toEqual([]);
  });

  it("leaves no page telling Paul to reload it by hand instead of a Try again button", () => {
    // A read that failed shows Unreadable, whose Try again does the reload; any other wording
    // ("can't show", "reload this page") would slip past the line above.
    const own = TSX.filter((f) => /reload (this|the) page/i.test(readFileSync(f, "utf8")));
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
