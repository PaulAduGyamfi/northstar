import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// The headless freeze (NS-477) may be lifted only by tests of the frozen sites' kept code: product
// code that called it would send applications on sites with no proven receipt.
const ROOT = join(import.meta.dirname, "..", "..", "..");
const SKIP = new Set(["node_modules", "dist", ".next", ".turbo", ".git"]);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(path);
  }
  return out;
}

describe("the headless freeze's lift (NS-477)", () => {
  const product = () =>
    ["packages", "apps", "evals", "scripts"]
      .flatMap((d) => sources(join(ROOT, d)))
      .map((f) => relative(ROOT, f))
      .filter((f) => !/\.test\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f) && !f.includes("/test/"));

  it("is never bound through the Apply Gateway's port outside tests", () => {
    const bound = product().filter((f) =>
      /headlessAllowed\s*[:=]/.test(readFileSync(join(ROOT, f), "utf8")),
    );
    expect(bound).toEqual([]);
  });

  it("is named only by tests and the file that defines it", () => {
    const named = ["packages", "apps", "evals", "scripts"]
      .flatMap((d) => sources(join(ROOT, d)))
      .filter((f) => readFileSync(f, "utf8").includes("liftHeadlessFreezeForTests"))
      .map((f) => relative(ROOT, f))
      .filter((f) => !/\.test\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f) && !f.includes("/src/test/"));
    expect(named).toEqual(["packages/domain/src/preparable.ts"]);
  });
});
