import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Paul's "I already have an account here" (NS-322, ADR-0039 item 3) is his alone. The mark is
// written only by `markAccountPaulOwned` (tenant-write.ts), and its one caller is the API's session
// endpoint, bound in apps/api/src/bin.ts. Nothing else in the repository may name the function,
// its reason or the reason's text: an agent, gateway or worker that wrote it would block
// Northstar from ever making an account on that site (the database's trigger already refuses the
// reason on any other move, and the mark's move to anyone but `user`).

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

// The function, the constant and the reason's own text (in any quotes).
const NAMES_THE_MARK = /markAccountPaulOwned|PAUL_OWNED_REASON|paul_owned/;

// Where it may be named: its definitions, the package entries, their tests and the one caller.
const ALLOWED = new Set([
  "packages/domain/src/tenant-account.ts",
  "packages/db/src/tenant-write.ts",
  "packages/db/src/index.ts",
  "packages/db/src/tenant.test.ts",
  "packages/db/src/generic-package-approval.test.ts",
  "packages/db/src/paul-owned-boundary.test.ts",
  "apps/api/src/bin.ts",
]);

describe("Paul's own-account mark (NS-322 slice 5)", () => {
  it(
    "is named only by its write path, its tests and the API's session wiring",
    async () => {
      const found: string[] = [];
      for (const file of await sources(repoRoot)) {
        const rel = relative(repoRoot, file).split(sep).join("/");
        if (ALLOWED.has(rel)) continue;
        if (NAMES_THE_MARK.test(await readFile(file, "utf8"))) found.push(rel);
      }
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  it(
    "names the mark only from the accounts endpoint's wiring in the API's bin",
    async () => {
      const bin = await readFile(join(repoRoot, "apps/api/src/bin.ts"), "utf8");
      // One call in the file, and it sits inside the `accountsEndpoints({ … })` block (up to its
      // closing `});` at the function's own indent), in its markPaulOwned port.
      const calls = bin.match(/markAccountPaulOwned\(/g) ?? [];
      const block = /accountsEndpoints\(\{[\s\S]*?\n {2}\}\);/.exec(bin)?.[0] ?? "";
      const inPort = /markPaulOwned: async[\s\S]*markAccountPaulOwned\(db,/.test(block);
      expect([calls.length, inPort]).toEqual([1, true]);
    },
    REPO_WALK_TIMEOUT_MS,
  );

  // `moveAccount` takes its actor from the caller, and the database trusts that column, so a
  // gateway or worker passing `user` could write Paul's mark (or take an account out of
  // `needs_human`) as if he had (security review of 5a). Only packages/db and the API speak as him.
  it(
    "lets no code outside packages/db and apps/api call the account moves as Paul",
    async () => {
      const found: string[] = [];
      for (const file of await sources(repoRoot)) {
        const rel = relative(repoRoot, file).split(sep).join("/");
        if (rel.startsWith("packages/db/") || rel.startsWith("apps/api/")) continue;
        const text = await readFile(file, "utf8");
        const moves = /\b(moveAccount|beginAccountCreation|registerTenant)\s*\(/.test(text);
        if (moves && /actor:\s*["'`]user["'`]/.test(text)) found.push(rel);
      }
      expect(found).toEqual([]);
    },
    REPO_WALK_TIMEOUT_MS,
  );
});
