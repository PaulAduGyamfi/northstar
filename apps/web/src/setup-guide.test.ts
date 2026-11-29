import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDE_SECTIONS, inGuide } from "./setup-guide";

// NS-307: every pointer to the setup guide names a section the guide really has. The guide is
// docs/runbooks/beta.md; a page names a section only through `inGuide`.
const WEB = join(import.meta.dirname, "..");
const RUNBOOK = readFileSync(join(WEB, "..", "..", "docs", "runbooks", "beta.md"), "utf8");

// The guide's own headings, "## …" and "### …", as written.
const HEADINGS = new Set(
  RUNBOOK.split("\n")
    .filter((line) => /^#{2,3} /.test(line))
    .map((line) => line.replace(/^#+ /, "").trim()),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$/.test(name) ? [path] : [];
  });
}

// Comments may say "setup guide"; only shown text has to go through `inGuide`. Limits: a pointer
// that never says "setup guide" ("the guide's … step") isn't caught, and neither is text after a
// "//" inside a string, which this simple stripping reads as a comment.
const stripComments = (source: string) =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("pointers to the setup guide (NS-307)", () => {
  it("names only sections the guide has as headings", () => {
    const missing = Object.values(GUIDE_SECTIONS).filter((title) => !HEADINGS.has(title));
    expect(missing).toEqual([]);
  });

  it("is written only through inGuide, so a page can't point at a section that isn't there", () => {
    const byHand = [...sourceFiles(join(WEB, "src")), ...sourceFiles(join(WEB, "app"))]
      .filter((path) => !path.endsWith("setup-guide.ts"))
      // `\s+`: JSX text the formatter wraps can split the two words across a line.
      .filter((path) => /setup\s+guide/i.test(stripComments(readFileSync(path, "utf8"))))
      .map((path) => path.slice(WEB.length + 1));
    expect(byHand).toEqual([]);
  });

  it("names the section in quotes", () => {
    expect(inGuide("inbox")).toBe('"Check your inbox" in the setup guide');
  });
});
