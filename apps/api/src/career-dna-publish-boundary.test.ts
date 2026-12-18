import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The share card's write path (NS-525, ADR-0081 item 1): only packages/db and the API's
// `cardPublishPorts` (career-dna-publish-ports.ts) may call `requestCardPublish`, `publishCard`
// or `revokeCardLink`. An agent, worker or gateway that called them could file, publish or take
// down Paul's public card without his click.

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
// Where code lives; Paul's gitignored data folders are never read.
const CODE_ROOTS = ["apps", "packages", "evals"];
// A walk of the code can pass vitest's 5 s default while every package's tests run (NS-258).
const WALK_TIMEOUT_MS = 30_000;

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
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sources(path)));
    else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(e.name)) out.push(path);
  }
  return out;
}

const NAMES_THE_WRITES = /\b(requestCardPublish|publishCard|revokeCardLink)\b/;

describe("the share card's write path (NS-525)", () => {
  it(
    "is named outside packages/db only by the API's card ports",
    async () => {
      const found: string[] = [];
      for (const root of CODE_ROOTS) {
        for (const file of await sources(join(repoRoot, root))) {
          const rel = relative(repoRoot, file).split(sep).join("/");
          if (rel.startsWith("packages/db/")) continue;
          if (rel === "apps/api/src/career-dna-publish-ports.ts") continue;
          if (rel === "apps/api/src/career-dna-publish-boundary.test.ts") continue;
          if (NAMES_THE_WRITES.test(await readFile(file, "utf8"))) found.push(rel);
        }
      }
      expect(found).toEqual([]);
    },
    WALK_TIMEOUT_MS,
  );
});
