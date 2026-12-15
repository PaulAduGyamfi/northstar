import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SectionNav } from "./section-nav";

describe("Related pages (UX-013, UX-019)", () => {
  const sections = [
    {
      name: "Inbox",
      pages: [
        ["/inbox", "Messages"],
        ["/interviews", "Interviews"],
      ],
    },
    {
      name: "Career development",
      pages: [
        ["/career-dna", "Career DNA"],
        ["/grow", "Growth plan"],
      ],
    },
  ] as const;
  for (const { name, pages } of sections) {
    it(`keeps both ${name} pages reachable and marks just the current page`, () => {
      for (const [current, label] of pages) {
        const page = readFileSync(join(import.meta.dirname, "../app", current, "page.tsx"), "utf8");
        expect(page).toContain(`<SectionNav current="${current}"`);
        const html = renderToStaticMarkup(<SectionNav current={current} />);
        expect(html).toContain(`aria-label="${name}"`);
        expect(html.match(/aria-current="page"/g)).toHaveLength(1);
        expect(html).toMatch(new RegExp(`<a [^>]*aria-current="page"[^>]*>${label}</a>`));
        expect(
          [...html.matchAll(/href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => m.slice(1)),
        ).toEqual(pages);
      }
    });
  }
});
