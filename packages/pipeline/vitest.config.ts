import { defineConfig } from "vitest/config";

// The pipeline's filing test uses @northstar/db's test database: the migrated PGlite
// snapshot is built once per run by its global setup (built to dist by `turbo run test`'s
// ^build dependency).
export default defineConfig({
  test: {
    // At most half the CPUs run test files at once: each worker holds a PGlite, and a full
    // `pnpm check` on a 4-CPU, 15 GB laptop ran out of memory with one worker per CPU in every
    // package at once (NS-430). Slower, never different.
    maxWorkers: "50%",
    globalSetup: ["../db/dist/test/global-setup.js"],
    // Headroom for the hooks: a test that changed the schema (a trigger it made and dropped)
    // makes the next createTestDb start a fresh PGlite from the snapshot, which passed the default
    // 10 s on a busy CI runner (file.test.ts on #324's run). Every assertion is unchanged.
    hookTimeout: 30_000,
    // One database per test file, emptied before each createTestDb call, as packages/db does
    // (NS-368): a fresh PGlite per test made every query run cold, and on a busy CI runner a
    // prepare-generic test's body passed the 5 s test limit (#794 health pass, #947's run).
    setupFiles: ["../db/dist/test/share-db-setup.js"],
  },
});
