import { defineConfig } from "vitest/config";

// The pipeline's filing test uses @northstar/db's test database: the migrated PGlite
// snapshot is built once per run by its global setup (built to dist by `turbo run test`'s
// ^build dependency).
export default defineConfig({
  test: {
    globalSetup: ["../db/dist/test/global-setup.js"],
    // Each database test's beforeEach opens a PGlite from that snapshot: past the default 10 s
    // hook limit on a busy CI runner (file.test.ts timed out on #324's run). The same fix as
    // apps/api's, apps/worker's and packages/funnel's. Only the setup gets longer; every
    // assertion is unchanged.
    hookTimeout: 30_000,
    // One database per test file, emptied before each createTestDb call, as packages/db does
    // (NS-368): a fresh PGlite per test made every query run cold, and on a busy CI runner a
    // prepare-generic test's body passed the 5 s test limit (#794 health pass, #947's run).
    setupFiles: ["../db/dist/test/share-db-setup.js"],
  },
});
