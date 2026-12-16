import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// An answer Paul typed himself (NS-341) is filed as his own words: the Gate request's actor is
// `user`, it cites nothing, and the Queue says "You wrote this answer yourself." Only his own
// typing may reach that path. Code that holds model output (the worker, the pipeline, the funnel)
// must never name it, or a model's draft could reach him labelled as his (security review).

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
// Gitignored top-level folders (Paul's data and local output): not code.
const LOCAL_ONLY = ["data", "private", "exports", "build", "coverage"];
// A walk of the whole tree can pass vitest's 5 s default while every package's tests run (NS-258).
const REPO_WALK_TIMEOUT_MS = 30_000;

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    if (dir === repoRoot && LOCAL_ONLY.includes(e.name)) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sources(path)));
    else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(e.name)) out.push(path);
  }
  return out;
}

const NAMES_IT = /fileTypedAnswer|requestTypedAnswer|saveApplicationAnswer/;

// Its definitions, the package entry, their tests and the one caller: the API's session route,
// bound in its bin.
const ALLOWED = new Set([
  "packages/db/src/approval-write.ts",
  "packages/db/src/answer-draft-write.ts",
  "packages/db/src/index.ts",
  "packages/db/src/answer-draft.test.ts",
  "packages/db/src/application-answer-write.ts",
  "packages/db/src/application-answer.test.ts",
  // Synthetic, per-application checkbox confirmations used to test the Gate.
  "packages/db/src/package-approval.test.ts",
  "packages/pipeline/src/generic.test.ts",
  // Synthetic Greenhouse form confirmations in the preparation test only.
  "packages/pipeline/src/prepare.test.ts",
  "packages/db/src/typed-answer-boundary.test.ts",
  "apps/api/src/bin.ts",
  // The API's port test, which files one to read it back.
  "apps/api/src/approval-ports.test.ts",
  // Synthetic browser fixture and real session API wiring only (NS-435); never worker runtime.
  "apps/worker/src/answer-browser-e2e.test.ts",
  // The session endpoints it serves: they name it in their notes and reach it only through the
  // port bin.ts binds.
  "apps/api/src/typed-answers.ts",
]);

describe("Paul's typed answers (NS-341)", () => {
  it(
    "are filed only by their write path, its tests and the API's session wiring",
    async () => {
      const found: string[] = [];
      for (const file of await sources(repoRoot)) {
        const rel = relative(repoRoot, file).split(sep).join("/");
        if (ALLOWED.has(rel)) continue;
        if (NAMES_IT.test(await readFile(file, "utf8"))) found.push(rel);
      }
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "are filed in the API's bin only from the typed answers endpoints' wiring",
    async () => {
      const bin = await readFile(join(repoRoot, "apps/api/src/bin.ts"), "utf8");
      const calls = bin.match(/fileTypedAnswer\(/g) ?? [];
      const block = /typedAnswerEndpoints\(\{[\s\S]*?\n {2}\}\);/.exec(bin)?.[0] ?? "";
      expect([calls.length, /fileTypedAnswer\(db,/.test(block)]).toEqual([1, true]);
    },
    REPO_WALK_TIMEOUT_MS,
  );
});
