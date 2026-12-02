import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// One clear main action per page (NS-301, #493): each polished page's own file names the main
// button style (`primary`) at most once, so two actions can never compete for the eye. A page
// may have none in a state with nothing to do (metrics with data). A tripwire, not a proof: it
// reads only the page's own file (a child component's button isn't counted), and a page may
// render one action from two branches that exclude each other (Pipeline's PrimaryLink).
const APP = join(import.meta.dirname, "..", "app");
const PAGES = [
  // Today (NS-328): its one main button follows the situation.
  "page.tsx",
  "pipeline/page.tsx",
  "pipeline/[id]/page.tsx",
  "pipeline/metrics/page.tsx",
  "inbox/page.tsx",
  "jobs/page.tsx",
  "grow/page.tsx",
  "health/page.tsx",
  "career-dna/page.tsx",
  "interviews/page.tsx",
];

describe("one main action per page", () => {
  it.each(PAGES)("%s has at most one main action", (page) => {
    const text = readFileSync(join(APP, page), "utf8");
    expect((text.match(/className="primary"/g) ?? []).length).toBeLessThanOrEqual(1);
  });
});
