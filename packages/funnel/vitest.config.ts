import { defineConfig } from "vitest/config";

// The funnel's database tests (status.test.ts, verification-store.test.ts and others) run on
// @northstar/db's test database: the migrated PGlite snapshot is built once per run by its global
// setup (built to dist by `turbo run test`'s ^build dependency).
export default defineConfig({
  test: {
    // At most half the CPUs run test files at once, as packages/pipeline does (NS-430): each
    // worker holds a PGlite. Slower, never different.
    maxWorkers: "50%",
    globalSetup: ["../db/dist/test/global-setup.js"],
    // Headroom for the hooks: before NS-544 each database test's beforeEach opened a PGlite from
    // that snapshot, which passed the default 10 s on a busy CI runner (mail-link-step and
    // verification-store on #305's run). With the shared database below, a hook starts a fresh
    // PGlite only after a test that changed the schema. Every assertion is unchanged.
    hookTimeout: 30_000,
    // One database per test file, emptied before each createTestDb call, as packages/db and
    // packages/pipeline do (NS-368, #794): a fresh PGlite per test made every query run cold, and
    // on a busy CI runner status.test.ts's longest test passed the 5 s test limit (NS-544, runs
    // 50406263970, 50411389122 and 50416150008). No timeout is raised; every assertion is unchanged.
    setupFiles: ["../db/dist/test/share-db-setup.js"],
  },
});
