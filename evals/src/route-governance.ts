import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// The route governance check (NS-502): every LLM route keeps its prompt in the prompt store,
// has an eval set the CLI runs, and is pinned to a model tier (ADR-0006, ADR-0013, ADR-0076).
// Plain code over the source text, so a route can't escape it by not being imported anywhere.

export type SourceFile = { path: string; text: string };

// `name` is null when the definition's name isn't a kebab-case string literal: the scan can't
// check such a route, so it counts as a problem rather than being skipped.
export type FoundRoute = { name: string | null; file: string; loadsPrompt: boolean };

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

// A route definition, and only a definition: a function's return type (`): Route<`), a typed
// variable (`const x: Route<`), or an object checked or cast as one (`satisfies|as Route<`).
// A parameter or field typed `route: Route<` uses a route and doesn't define one.
// Group 1 is set for the first two shapes: the object follows, so the name is the first
// `name: …` after it (before the next definition). Otherwise the object came first, so it is
// the last `name: …` before.
const DEFINITION =
  /(\)\s*:|\b(?:const|let|var)\s+[\w$]+\s*:)\s*Route<|\b(?:satisfies|as)\s+Route</g;
// Any `name:` value up to the end of its line, so a non-literal name is seen too.
const NAME_FIELD = /\bname:\s*([^,\n}]+)/g;
const KEBAB_LITERAL = /^"([a-z0-9]+(?:-[a-z0-9]+)*)"$/;
// A prompt written in code: an object under `prompt:` with an `id` or `text` key, in any order.
// Routes take theirs from loadPrompt. No `;` inside, so the Route type's own
// `prompt: { id: string; … }` isn't one.
const INLINE_PROMPT = /\bprompt:\s*\{[^};]*\b(?:id|text)\s*:[^};]*\}/g;
const PROMPT_ID = /\bid:\s*"([^"]+)"/;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The routes one file defines, and whether each reads its own prompt from the store.
export function routesIn(file: SourceFile): FoundRoute[] {
  const found: FoundRoute[] = [];
  const matches = [...file.text.matchAll(DEFINITION)];
  matches.forEach((match, i) => {
    const forward = match[1] !== undefined;
    const end = matches[i + 1]?.index ?? file.text.length;
    const raw = forward
      ? [...file.text.slice(match.index, end).matchAll(NAME_FIELD)][0]?.[1]
      : [...file.text.slice(0, match.index).matchAll(NAME_FIELD)].at(-1)?.[1];
    const name = KEBAB_LITERAL.exec(raw?.trim() ?? "")?.[1] ?? null;
    const loadsPrompt =
      name !== null && new RegExp(`loadPrompt\\(\\s*"${escapeRegExp(name)}"`).test(file.text);
    found.push({ name, file: file.path, loadsPrompt });
  });
  return found;
}

// Every broken rule, one line each, naming the file and the route.
export function governanceProblems(files: readonly SourceFile[], rules: Governance): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const file of files) {
    for (const inline of file.text.matchAll(INLINE_PROMPT)) {
      const id = PROMPT_ID.exec(inline[0])?.[1];
      const which = id === undefined ? "" : ` for route "${id}"`;
      problems.push(
        `${file.path}: an inline prompt object${which}; load it from @northstar/prompts`,
      );
    }
    for (const route of routesIn(file)) {
      if (route.name === null) {
        problems.push(
          `${route.file}: a Route definition whose name isn't a "kebab-case" string literal`,
        );
        continue;
      }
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
// output (packages/llm's test routes live in its src/test/).
export function sourceFiles(root: string): SourceFile[] {
  const files: SourceFile[] = [];
  for (const group of ["packages", "apps"]) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const pkg of readdirSync(groupDir)) {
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
    const stat = lstatSync(path);
    // Never follow a symlink: it could lead out of the source tree (to private/ or data/).
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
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
