import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TryForm } from "../app/try/career-dna/try-form";
import { CONSENT_LABEL } from "./try-dna";

// The public Career DNA preview's page (NS-540, ADR-0086 items 8 and 10): its form's markup and
// what its files never do. No browser, no network.

// A file's code without its comment lines, so a comment naming what it avoids never counts.
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
const FILES = [
  "../app/try/career-dna/page.tsx",
  "../app/try/career-dna/try-form.tsx",
  "./try-dna.ts",
];

describe("the preview page's form", () => {
  const html = renderToStaticMarkup(<TryForm waitlist={null} />);

  it("labels the file box, puts the box to tick inside its own label, and announces its answer", () => {
    expect([
      html.includes('<label for="resume">'),
      html.includes('id="resume"'),
      html.includes(`<input type="checkbox" name="consent"/>${CONSENT_LABEL}</label>`),
      html.includes('role="status"'),
      html.match(/class="primary"/g)?.length,
    ]).toEqual([true, true, true, true, 1]);
  });
});

describe("the preview page's files", () => {
  it("read no session and live outside the signed-in shell", () => {
    const found = FILES.filter((f) => /AppShell|readSession|readApi|cookies\(/.test(read(f)));
    expect(found).toEqual([]);
  });

  it("never put the file or the report in browser storage, a cookie or the address", () => {
    const found = FILES.filter((f) =>
      /localStorage|sessionStorage|document\.cookie|history\.(push|replace)State|location\.(href|search) =/.test(
        read(f),
      ),
    );
    expect(found).toEqual([]);
  });
});
