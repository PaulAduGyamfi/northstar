import { defineConfig } from "vitest/config";

// The migrated test database is built once per run, before any test (src/test/global-setup.ts),
// and each test file shares one copy of it (src/test/share-db-setup.ts).
export default defineConfig({
  test: {
    // At most half the CPUs run test files at once: each worker holds a PGlite, and a full
    // `pnpm check` on a 4-CPU, 15 GB laptop ran out of memory with one worker per CPU in every
    // package at once (NS-430). Slower, never different.
    maxWorkers: "50%",
    globalSetup: ["./src/test/global-setup.ts"],
    // One database per test file, emptied before each createTestDb call (NS-368).
    setupFiles: ["./src/test/share-db-setup.ts"],
  },
});
