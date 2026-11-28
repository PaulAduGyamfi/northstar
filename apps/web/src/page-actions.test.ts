import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// One clear main action per page (NS-301, #493): each polished page's own file names the main
// button style (`primary`) at most once, so two actions can never compete for the eye.
const APP = join(import.meta.dirname, "..", "app");
const PAGES = ["pipeline/page.tsx", "pipeline/[id]/page.tsx", "pipeline/metrics/page.tsx"];

describe("one main action per page", () => {
  it.each(PAGES)("%s has at most one main action", (page) => {
    const text = readFileSync(join(APP, page), "utf8");
    expect((text.match(/className="primary"/g) ?? []).length).toBeLessThanOrEqual(1);
  });
});
