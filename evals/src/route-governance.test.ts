import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  foldersIn,
  type Governance,
  governanceProblems,
  routesIn,
  type SourceFile,
  sourceFiles,
} from "./route-governance.js";
import { registry } from "./routes.js";
import { TIER_PINS } from "./tier-pins.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// A route written as every governed route is: a typed function loading its own prompt.
const governed = (name: string): SourceFile => ({
  path: `packages/demo/src/${name}.ts`,
  text: `export function demoRoute(): Route<In, Out> {
  const prompt = loadPrompt("${name}", 1);
  return { name: "${name}", prompt, effort: "low" };
}`,
});

const rulesFor = (names: readonly string[]): Governance => ({
  promptFolders: new Set(names),
  evalFolders: new Set(names),
  registered: new Set(names),
  pinned: new Set(names),
});

describe("route governance on the repository (NS-502)", () => {
  it("finds every registered route, each with its prompt file, eval set and tier pin", () => {
    const files = sourceFiles(ROOT);
    const rules: Governance = {
      ...foldersIn(ROOT),
      registered: new Set(Object.keys(registry)),
      pinned: new Set(Object.keys(TIER_PINS)),
    };
    expect(governanceProblems(files, rules)).toEqual([]);
    const found = files.flatMap(routesIn).map((r) => r.name);
    expect(found.sort()).toEqual(Object.keys(registry).sort());
  });
});

describe("governanceProblems", () => {
  it("passes a governed route", () => {
    expect(governanceProblems([governed("demo-route")], rulesFor(["demo-route"]))).toEqual([]);
  });

  it("names the file and route of an inline prompt", () => {
    const file: SourceFile = {
      path: "apps/api/src/inline.ts",
      text: `const SYSTEM = "Extract things.";
export function inlineRoute(): Route<In, Out> {
  return { name: "inline-route", prompt: { id: "inline-route", version: 1, text: SYSTEM } };
}`,
    };
    expect(governanceProblems([file], rulesFor(["inline-route"]))).toEqual([
      "apps/api/src/inline.ts: an inline prompt object; load it from @northstar/prompts",
      'apps/api/src/inline.ts: route "inline-route" doesn\'t load its prompt with loadPrompt("inline-route", …)',
    ]);
  });

  it("names a route with no prompt folder, eval set, registration or tier pin", () => {
    const rules: Governance = {
      promptFolders: new Set(),
      evalFolders: new Set(),
      registered: new Set(),
      pinned: new Set(),
    };
    expect(governanceProblems([governed("new-route")], rules)).toEqual([
      'packages/demo/src/new-route.ts: route "new-route" has no packages/prompts/prompts/new-route/',
      'packages/demo/src/new-route.ts: route "new-route" has no evals/new-route/cases.jsonl',
      'packages/demo/src/new-route.ts: route "new-route" isn\'t registered in evals/src/routes.ts',
      'packages/demo/src/new-route.ts: route "new-route" isn\'t pinned in evals/src/tier-pins.ts',
    ]);
  });

  it("finds a route typed with satisfies as well as a return type", () => {
    const file: SourceFile = {
      path: "packages/demo/src/const-route.ts",
      text: `const route = { name: "const-route", prompt: loadPrompt("const-route", 1) } satisfies Route<In, Out>;`,
    };
    expect(routesIn(file)).toEqual([
      { name: "const-route", file: "packages/demo/src/const-route.ts", loadsPrompt: true },
    ]);
    expect(governanceProblems([file], rulesFor(["const-route"]))).toEqual([]);
  });

  it("names a registered eval whose route the scan didn't find", () => {
    expect(governanceProblems([], rulesFor(["lost-route"]))).toEqual([
      'evals/src/routes.ts: "lost-route" is registered but no route definition was found',
    ]);
  });
});
