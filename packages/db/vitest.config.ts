import { defineConfig } from "vitest/config";

// The migrated test database is built once per run, before any test (src/test/global-setup.ts),
// and each test file shares one copy of it (src/test/share-db-setup.ts).
export default defineConfig({
  test: {
    globalSetup: ["./src/test/global-setup.ts"],
    // One database per test file, emptied before each createTestDb call (NS-368).
    setupFiles: ["./src/test/share-db-setup.ts"],
  },
});
