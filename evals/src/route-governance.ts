import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// The route governance check (NS-502): every LLM route keeps its prompt in the prompt store,
// has an eval set the CLI runs, and is pinned to a model tier (ADR-0006, ADR-0013, ADR-0076).
// Plain code over the source text, so a route can't escape it by not being imported anywhere.

export type SourceFile = { path: string; text: string };

export type FoundRoute = { name: string; file: string; loadsPrompt: boolean };

export type Governance = {
  // Folders under packages/prompts/prompts.
  promptFolders: ReadonlySet<string>;
  // Folders under evals/ holding a cases.jsonl.
  evalFolders: ReadonlySet<string>;
  // Routes the eval CLI runs (evals/src/routes.ts).
  registered: ReadonlySet<string>;
  // Routes the tier test pins (evals/src/tier-pins.ts).
  pinned: ReadonlySet<string>;
};

// A route definition: a function or value typed as a Route. After `: Route<` (a return or
// variable type) its name is the first `name: "…"` that follows; after `satisfies Route<` or
// `as Route<` the object came first, so it is the last `name: "…"` before.
const DEFINITION = /(:|\bsatisfies|\bas)\s*Route</g;
const ROUTE_NAME = /\bname:\s*"([a-z0-9]+(?:-[a-z0-9]+)*)"/;
const ROUTE_NAMES = /\bname:\s*"([a-z0-9]+(?:-[a-z0-9]+)*)"/g;
// A prompt written in code: `prompt: { id: …`. Routes take theirs from loadPrompt.
const INLINE_PROMPT = /\bprompt:\s*\{\s*id:/;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The routes one file defines, and whether each reads its own prompt from the store.
export function routesIn(file: SourceFile): FoundRoute[] {
  const found: FoundRoute[] = [];
  for (const match of file.text.matchAll(DEFINITION)) {
    const name =
      match[1] === ":"
        ? ROUTE_NAME.exec(file.text.slice(match.index))?.[1]
        : [...file.text.slice(0, match.index).matchAll(ROUTE_NAMES)].at(-1)?.[1];
    if (name === undefined) continue;
    const loadsPrompt = new RegExp(`loadPrompt\\(\\s*"${escapeRegExp(name)}"`).test(file.text);
    found.push({ name, file: file.path, loadsPrompt });
  }
  return found;
}

// Every broken rule, one line each, naming the file and the route.
export function governanceProblems(files: readonly SourceFile[], rules: Governance): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const file of files) {
    if (INLINE_PROMPT.test(file.text)) {
      problems.push(`${file.path}: an inline prompt object; load it from @northstar/prompts`);
    }
    for (const route of routesIn(file)) {
      names.add(route.name);
      const at = `${route.file}: route "${route.name}"`;
      if (!route.loadsPrompt) {
        problems.push(`${at} doesn't load its prompt with loadPrompt("${route.name}", …)`);
      }
      if (!rules.promptFolders.has(route.name)) {
        problems.push(`${at} has no packages/prompts/prompts/${route.name}/`);
      }
      if (!rules.evalFolders.has(route.name)) {
        problems.push(`${at} has no evals/${route.name}/cases.jsonl`);
      }
      if (!rules.registered.has(route.name)) {
        problems.push(`${at} isn't registered in evals/src/routes.ts`);
      }
      if (!rules.pinned.has(route.name)) {
        problems.push(`${at} isn't pinned in evals/src/tier-pins.ts`);
      }
    }
  }
  // A registered eval whose route the scan didn't find: the route moved out of reach of the
  // scan, or the scan broke. Either way the check would be passing on nothing.
  for (const name of rules.registered) {
    if (!names.has(name)) {
      problems.push(
        `evals/src/routes.ts: "${name}" is registered but no route definition was found`,
      );
    }
  }
  return problems;
}

// Source files the scan reads: packages/*/src and apps/*/src, not tests, test folders, build
// output or packages/llm (which defines the Route type and its test routes).
export function sourceFiles(root: string): SourceFile[] {
  const files: SourceFile[] = [];
  for (const group of ["packages", "apps"]) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const pkg of readdirSync(groupDir)) {
      if (group === "packages" && pkg === "llm") continue;
      const src = join(groupDir, pkg, "src");
      if (existsSync(src)) walk(src, root, files);
    }
  }
  return files;
}

const SKIP_DIRS = new Set(["node_modules", "dist", "test", ".next"]);
const IS_SOURCE = /\.tsx?$/;
const IS_TEST = /\.test\.tsx?$/;

function walk(dir: string, root: string, files: SourceFile[]): void {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(entry)) walk(path, root, files);
    } else if (IS_SOURCE.test(entry) && !IS_TEST.test(entry) && !entry.endsWith(".d.ts")) {
      files.push({ path: relative(root, path), text: readFileSync(path, "utf8") });
    }
  }
}

// The folders the rules look for, read from the repository.
export function foldersIn(root: string): Pick<Governance, "promptFolders" | "evalFolders"> {
  const prompts = join(root, "packages", "prompts", "prompts");
  const evals = join(root, "evals");
  return {
    promptFolders: new Set(existsSync(prompts) ? readdirSync(prompts) : []),
    evalFolders: new Set(
      readdirSync(evals).filter((d) => existsSync(join(evals, d, "cases.jsonl"))),
    ),
  };
}
